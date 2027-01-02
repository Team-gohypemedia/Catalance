import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createVersionedSetting } from "../../admin-ops/versioned-setting.js";
import { PAGE_SEO_KEY, normalizePageSeo } from "../page-seo-settings.js";
import { createAdminPageSeoRouter, createPublicPageSeoRouter } from "../../../routes/page-seo.routes.js";

const fakeStore = () => {
  const rows = new Map();
  const saved = [];
  return createVersionedSetting({
    key: PAGE_SEO_KEY,
    normalize: normalizePageSeo,
    prisma: {
      whatsAppBotSetting: {
        findUnique: async ({ where }) => rows.get(where.key) || null,
        upsert: async ({ where, create, update }) => {
          const row = rows.has(where.key) ? { ...rows.get(where.key), ...update } : create;
          rows.set(where.key, row);
          return row;
        },
      },
    },
    versions: {
      save: async (entry) => saved.push({ ...entry, id: `v${saved.length + 1}` }),
      list: async () => saved,
      get: async (id) => saved.find((entry) => entry.id === id) || null,
    },
  });
};

test("normalize keeps only clean, changed fields", () => {
  assert.deepEqual(normalizePageSeo(null), { pages: {} });
  assert.deepEqual(
    normalizePageSeo({ pages: { home: { title: "  New\n<b>title ", description: "" }, about: {}, "bad key": { title: "x" } } }),
    { pages: { home: { title: "New btitle" } } },
  );
});

test("save, restore and the public read", async () => {
  const store = fakeStore();
  const app = express();
  app.use(express.json());
  app.use("/public", createPublicPageSeoRouter({ getStore: () => store }));
  app.use("/admin", createAdminPageSeoRouter({ getStore: () => store }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = "GET", body) => {
    const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: response.status, data: (await response.json()).data };
  };
  try {
    assert.equal((await call("/admin", "PUT", {})).status, 400);
    await call("/admin", "PUT", { pages: { home: { title: "One" } } });
    const second = await call("/admin", "PUT", { pages: { home: { title: "Two" } } });
    assert.equal(second.data.history.length, 1);
    assert.equal((await call("/public")).data.pages.home.title, "Two");
    const restored = await call("/admin/restore", "POST", { versionId: "v1" });
    assert.equal(restored.data.pages.home.title, "One");
    assert.equal((await call("/admin/restore", "POST", { versionId: "none" })).status, 404);
  } finally {
    server.close();
  }
});
