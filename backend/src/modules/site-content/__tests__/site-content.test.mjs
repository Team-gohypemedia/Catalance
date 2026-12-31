// Website content (round 4, E1): settings read/validate, Save/History/Restore, the public payload,
// the delivered-projects count and the requirement box placeholder input. Fakes only, no database.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  DEFAULT_HERO_SUBTITLE,
  DEFAULT_HERO_TITLE,
  DEFAULT_SITE_CONTENT,
  SITE_CONTENT_KEY,
  SITE_CONTENT_SCOPE,
  SiteContentError,
  createSiteContentStore,
  currentChatStyle,
  isSafePhotoUrl,
  normalizeSiteContent,
  refreshChatStyle,
  resetChatStyleCache,
  toPublicSiteContent,
  validateSiteContent,
} from "../site-content.js";
import { createDeliveredCounter, deliveredWhereCandidates } from "../delivered-count.js";
import {
  DEFAULT_REQUIREMENT_PLACEHOLDER,
  readRequirementPlaceholderInput,
  requirementPlaceholderFor,
} from "../requirement-placeholder.js";
import { createAdminSiteContentRouter, createPublicSiteContentRouter } from "../../../routes/site-content.routes.js";

const quiet = { warn() {} };

const fakePrisma = ({ failReads = false } = {}) => {
  const rows = new Map();
  return {
    rows,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => {
        if (failReads) throw new Error("db down");
        return rows.get(where.key) || null;
      },
      upsert: async ({ where, create, update }) => {
        const existing = rows.get(where.key);
        const row = existing ? { ...existing, ...update, updatedAt: new Date() } : { ...create, updatedAt: new Date() };
        rows.set(where.key, row);
        return row;
      },
    },
    user: { findMany: async () => [{ id: "admin-1", fullName: "Admin One" }] },
  };
};

const fakeVersions = () => {
  const list = [];
  return {
    list: async (scope) => list.filter((row) => row.scope === scope),
    get: async (id) => list.find((row) => row.id === id) || null,
    save: async ({ scope, value, note, userId }) => {
      const row = { id: `v${list.length + 1}`, scope, value: JSON.parse(JSON.stringify(value)), note, createdById: userId || null, createdAt: new Date("2026-12-31T10:00:00Z") };
      list.unshift(row);
      return row.id;
    },
    rows: list,
  };
};

const review = (overrides = {}) => ({ name: "Priya", role: "Owner, Example Cafe", text: "They delivered on time.", photoUrl: "", rating: 5, visible: true, ...overrides });

test("defaults: agreed hero texts, badge off, no testimonials, chat 3 questions / 2 lines", () => {
  const value = normalizeSiteContent(null);
  assert.equal(value.heroTitle, "We don't just find you experts. We get your work done. Or your money back.");
  assert.equal(value.heroSubtitle, DEFAULT_HERO_SUBTITLE);
  assert.equal(value.showProjectsDelivered, false);
  assert.deepEqual(value.testimonials, []);
  assert.deepEqual(value.chat, { maxQuestions: 3, replyLines: 2 });
  assert.deepEqual(DEFAULT_SITE_CONTENT.testimonials, []);
});

test("validate: accepts a full value and cleans it", () => {
  const { value, errors } = validateSiteContent({
    heroTitle: "  Work   done  ",
    heroSubtitle: "A manager runs it.",
    showProjectsDelivered: true,
    testimonials: [review({ id: "a1", text: "Line one\r\n\r\n\r\nLine two" }), review({ name: "Rahul", visible: false, rating: "" })],
    chat: { maxQuestions: "4", replyLines: 3 },
  });
  assert.deepEqual(errors, []);
  assert.equal(value.heroTitle, "Work done");
  assert.equal(value.testimonials[0].id, "a1");
  assert.equal(value.testimonials[0].text, "Line one\n\nLine two");
  assert.equal(value.testimonials[1].visible, false);
  assert.equal(value.testimonials[1].rating, null);
  assert.ok(value.testimonials[1].id);
  assert.deepEqual(value.chat, { maxQuestions: 4, replyLines: 3 });
});

test("validate: says what is wrong", () => {
  const { errors } = validateSiteContent({
    heroTitle: " ",
    testimonials: [{ name: "", text: "", photoUrl: "javascript:alert(1)", rating: 9 }],
    chat: { maxQuestions: 99, replyLines: 0 },
  });
  const fields = errors.map((error) => error.field);
  for (const field of ["heroTitle", "testimonials.0.name", "testimonials.0.text", "testimonials.0.photoUrl", "testimonials.0.rating", "chat.maxQuestions", "chat.replyLines"]) {
    assert.ok(fields.includes(field), `expected an error for ${field}`);
  }
  assert.equal(validateSiteContent("nope").errors[0].field, "value");
  assert.equal(validateSiteContent({ chat: { maxQuestions: "" } }).value.chat.maxQuestions, null, "empty = no limit");
});

test("photo links: https/http or a site path only", () => {
  assert.equal(isSafePhotoUrl("https://assets.example.com/a.jpg"), true);
  assert.equal(isSafePhotoUrl("/images/a.jpg"), true);
  assert.equal(isSafePhotoUrl("//evil.example.com/a.jpg"), false);
  assert.equal(isSafePhotoUrl("javascript:alert(1)"), false);
  assert.equal(isSafePhotoUrl("data:image/png;base64,AAA"), false);
});

test("normalize keeps the good parts of a damaged stored value", () => {
  const value = normalizeSiteContent({ heroTitle: "", heroSubtitle: 42, showProjectsDelivered: "yes", testimonials: [review(), { name: "x" }], chat: { maxQuestions: 0, replyLines: 4 } });
  assert.equal(value.heroTitle, DEFAULT_HERO_TITLE);
  assert.equal(value.heroSubtitle, "42");
  assert.equal(value.showProjectsDelivered, false);
  assert.equal(value.testimonials.length, 1);
  assert.deepEqual(value.chat, { maxQuestions: 3, replyLines: 4 });
});

test("public payload: visible reviews only, badge count only when switched on and above zero", () => {
  const stored = { showProjectsDelivered: true, testimonials: [review({ id: "a" }), review({ id: "b", visible: false })] };
  const shown = toPublicSiteContent(stored, { deliveredCount: 12 });
  assert.deepEqual(Object.keys(shown).sort(), ["heroSubtitle", "heroTitle", "projectsDelivered", "testimonials"]);
  assert.deepEqual(shown.projectsDelivered, { show: true, count: 12 });
  assert.deepEqual(shown.testimonials.map((entry) => entry.id), ["a"]);
  assert.deepEqual(Object.keys(shown.testimonials[0]).sort(), ["id", "name", "photoUrl", "rating", "role", "text"]);
  assert.equal(shown.testimonials[0].photoUrl, null);
  assert.deepEqual(toPublicSiteContent(stored, { deliveredCount: 0 }).projectsDelivered, { show: false, count: null });
  assert.deepEqual(toPublicSiteContent({ ...stored, showProjectsDelivered: false }, { deliveredCount: 12 }).projectsDelivered, { show: false, count: null });
  assert.deepEqual(toPublicSiteContent(null).testimonials, []);
});

test("store: save keeps a copy of what it replaces, history lists it, restore puts it back", async () => {
  const prisma = fakePrisma();
  const versions = fakeVersions();
  const store = createSiteContentStore({ prisma, versions, logger: quiet });

  const first = await store.set({ heroTitle: "First title" }, { userId: "admin-1", note: "launch copy" });
  assert.equal(first.value.heroTitle, "First title");
  assert.equal(prisma.rows.get(SITE_CONTENT_KEY).value.heroTitle, "First title");
  assert.equal(versions.rows[0].scope, SITE_CONTENT_SCOPE);
  assert.equal(versions.rows[0].value.heroTitle, DEFAULT_HERO_TITLE, "the defaults are kept before the first change");

  await store.set({ heroTitle: "Second title" }, { userId: "admin-1" });
  const history = await store.history();
  assert.equal(history.length, 2);
  assert.equal(history[0].createdByName, "Admin One");
  const copyOfFirst = versions.rows.find((row) => row.value.heroTitle === "First title");
  const restored = await store.restore(copyOfFirst.id, { userId: "admin-1" });
  assert.equal(restored.value.heroTitle, "First title");
  assert.equal(versions.rows[0].value.heroTitle, "Second title", "restore keeps a copy of the current value too");

  await assert.rejects(store.restore("missing"), (error) => error instanceof SiteContentError && error.statusCode === 404);
  await assert.rejects(store.set({ heroTitle: "" }), (error) => error instanceof SiteContentError && error.statusCode === 400 && error.errors.length === 1);
});

test("store: read never throws and falls back to the defaults", async () => {
  const store = createSiteContentStore({ prisma: fakePrisma({ failReads: true }), versions: fakeVersions(), logger: quiet });
  const value = await store.read();
  assert.equal(value.heroTitle, DEFAULT_HERO_TITLE);
  const noDb = createSiteContentStore({ prisma: null, versions: fakeVersions(), logger: quiet });
  assert.equal((await noDb.read()).showProjectsDelivered, false);
  await assert.rejects(noDb.get(), (error) => error.statusCode === 503);
});

test("chat style: defaults before the first read, then the saved values; never throws", async () => {
  resetChatStyleCache();
  assert.deepEqual(currentChatStyle(), { maxQuestions: 3, replyLines: 2 });
  await refreshChatStyle({ force: true, read: async () => normalizeSiteContent({ chat: { maxQuestions: 5, replyLines: 1 } }) });
  assert.deepEqual(currentChatStyle(), { maxQuestions: 5, replyLines: 1 });
  await refreshChatStyle({ force: true, read: async () => normalizeSiteContent({ chat: { maxQuestions: "" } }) });
  assert.equal(currentChatStyle().maxQuestions, null, "no limit");
  await refreshChatStyle({ force: true, read: async () => { throw new Error("down"); } });
  assert.equal(currentChatStyle().maxQuestions, null, "a failed read keeps the last style");
  resetChatStyleCache();
});

test("delivered count: completed only, leaves out test projects, deleted/internal/test-account filters when the columns exist", async () => {
  const withColumns = { _runtimeDataModel: { models: { Project: { fields: [{ name: "deletedAt" }, { name: "isInternal" }] }, User: { fields: [{ name: "isTest" }] } } } };
  const [strict, base] = deliveredWhereCandidates({ prisma: withColumns, testIds: ["p9"] });
  assert.deepEqual(strict, { status: "COMPLETED", id: { notIn: ["p9"] }, deletedAt: null, isInternal: { not: true }, owner: { isTest: { not: true } } });
  assert.deepEqual(base, { status: "COMPLETED", id: { notIn: ["p9"] } });

  const withoutColumns = { _runtimeDataModel: { models: { Project: { fields: [{ name: "status" }] }, User: { fields: [] } } } };
  assert.deepEqual(deliveredWhereCandidates({ prisma: withoutColumns }), [{ status: "COMPLETED" }]);

  // The strict query fails (columns not migrated yet): the count is made without them.
  const calls = [];
  const prisma = {
    ...withColumns,
    project: {
      count: async ({ where }) => {
        calls.push(where);
        if (where.deletedAt === null) throw new Error('column "deletedAt" does not exist');
        return 7;
      },
    },
  };
  let clock = 0;
  const counter = createDeliveredCounter({ prisma, listTestIds: async () => [], now: () => clock, logger: quiet });
  assert.equal(await counter.count(), 7);
  assert.equal(calls.length, 2);
  assert.equal(await counter.count(), 7);
  assert.equal(calls.length, 2, "cached");
  clock += 6 * 60 * 1000;
  await counter.count();
  assert.equal(calls.length, 4, "counted again after 5 minutes");

  const broken = createDeliveredCounter({ prisma: { project: { count: async () => { throw new Error("down"); } } }, listTestIds: async () => [], logger: quiet });
  assert.equal(await broken.count(), null);
});

test("requirement placeholder: kept when not sent, cleaned, empty = default, too long refused", () => {
  assert.deepEqual(readRequirementPlaceholderInput({ name: "x" }), { set: false });
  assert.deepEqual(readRequirementPlaceholderInput({ requirementPlaceholder: "  Which pages   do you need? " }), { set: true, value: "Which pages do you need?" });
  assert.deepEqual(readRequirementPlaceholderInput({ requirementPlaceholder: "" }), { set: true, value: null });
  assert.throws(() => readRequirementPlaceholderInput({ requirementPlaceholder: "x".repeat(301) }), /under 300/);
  assert.equal(requirementPlaceholderFor({ requirementPlaceholder: "Tell us about your gym" }), "Tell us about your gym");
  assert.equal(requirementPlaceholderFor({}), DEFAULT_REQUIREMENT_PLACEHOLDER);
});

const withServer = async (mount, run) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "ADMIN" };
    next();
  });
  mount(app);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

test("public endpoint: shape, cache header, count only asked when the badge is on", async () => {
  const prisma = fakePrisma();
  const store = createSiteContentStore({ prisma, versions: fakeVersions(), logger: quiet });
  let counted = 0;
  const countDelivered = async () => {
    counted += 1;
    return 31;
  };
  await withServer(
    (app) => app.use("/site-content", createPublicSiteContentRouter({ getStore: () => store, countDelivered })),
    async (base) => {
      let response = await fetch(`${base}/site-content`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /max-age=60/);
      let body = await response.json();
      assert.equal(body.data.heroTitle, DEFAULT_HERO_TITLE);
      assert.deepEqual(body.data.projectsDelivered, { show: false, count: null });
      assert.deepEqual(body.data.testimonials, []);
      assert.equal(counted, 0);

      await store.set({ showProjectsDelivered: true, testimonials: [review({ id: "r1" }), review({ id: "r2", visible: false })] });
      response = await fetch(`${base}/site-content`);
      body = await response.json();
      assert.deepEqual(body.data.projectsDelivered, { show: true, count: 31 });
      assert.deepEqual(body.data.testimonials.map((entry) => entry.id), ["r1"]);
      assert.equal(JSON.stringify(body).includes("updatedById"), false);
    },
  );
});

test("admin endpoint: get, save with errors, restore", async () => {
  const prisma = fakePrisma();
  const versions = fakeVersions();
  const store = createSiteContentStore({ prisma, versions, logger: quiet });
  await withServer(
    (app) => app.use("/admin/site-content", createAdminSiteContentRouter({ getStore: () => store, countDelivered: async () => 4 })),
    async (base) => {
      const url = `${base}/admin/site-content`;
      let body = await (await fetch(url)).json();
      assert.equal(body.data.isDefault, true);
      assert.equal(body.data.deliveredCount, 4);
      assert.deepEqual(body.data.history, []);
      assert.equal(body.data.defaults.chat.maxQuestions, 3);

      let response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: { heroTitle: "" } }) });
      assert.equal(response.status, 400);
      body = await response.json();
      assert.equal(body.errors[0].field, "heroTitle");

      response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: { heroTitle: "New title", chat: { maxQuestions: 2, replyLines: 2 } }, note: "test" }) });
      assert.equal(response.status, 200);
      body = await response.json();
      assert.equal(body.data.value.heroTitle, "New title");
      assert.equal(body.data.value.chat.maxQuestions, 2);
      assert.equal(body.data.history.length, 1);

      response = await fetch(`${url}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: body.data.history[0].id }) });
      body = await response.json();
      assert.equal(body.data.value.heroTitle, DEFAULT_HERO_TITLE);

      response = await fetch(`${url}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: "nope" }) });
      assert.equal(response.status, 404);
    },
  );
});
