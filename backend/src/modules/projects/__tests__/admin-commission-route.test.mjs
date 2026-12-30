// Admin API for the commission setting (routes/admin-commission.routes.js), with a fake store.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAdminCommissionRouter } from "../../../routes/admin-commission.routes.js";
import { CommissionSettingError } from "../commission-setting.js";

const fakeStore = () => {
  let percent = 50;
  const history = [];
  return {
    get: async () => ({ percent, defaultPercent: 50, min: 1, max: 90, isDefault: percent === 50, updatedAt: null }),
    history: async () => [...history],
    set: async (value, { note } = {}) => {
      if (!Number.isInteger(value) || value < 1 || value > 90) throw new CommissionSettingError("Commission must be a whole number from 1 to 90.");
      percent = value;
      history.unshift({ id: `v${history.length + 1}`, percent: value, note: note || null });
    },
    restore: async (versionId) => {
      const row = history.find((entry) => entry.id === versionId);
      if (!row) throw new CommissionSettingError("That saved version was not found.", 404);
      percent = row.percent;
    },
  };
};

const withServer = async (store, run) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "ADMIN" };
    next();
  });
  app.use("/commission", createAdminCommissionRouter({ getStore: () => store }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/commission`;
  try {
    await run(async (path, options = {}) => {
      const response = await fetch(`${base}${path}`, {
        ...options,
        headers: { "Content-Type": "application/json" },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      return { status: response.status, json: await response.json() };
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

test("GET, PUT and restore the commission", async () => {
  await withServer(fakeStore(), async (call) => {
    const first = await call("/");
    assert.equal(first.status, 200);
    assert.equal(first.json.data.percent, 50);
    assert.deepEqual(first.json.data.history, []);

    const saved = await call("/", { method: "PUT", body: { percent: 40, note: "Jan" } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.data.percent, 40);
    assert.equal(saved.json.data.history[0].note, "Jan");

    await call("/", { method: "PUT", body: { percent: 45 } });
    const restored = await call("/restore", { method: "POST", body: { versionId: "v1" } });
    assert.equal(restored.json.data.percent, 40);
  });
});

test("bad values and unknown versions are refused with a plain message", async () => {
  await withServer(fakeStore(), async (call) => {
    const bad = await call("/", { method: "PUT", body: { percent: 95 } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.message, /whole number from 1 to 90/);
    const missing = await call("/restore", { method: "POST", body: { versionId: "nope" } });
    assert.equal(missing.status, 404);
  });
});
