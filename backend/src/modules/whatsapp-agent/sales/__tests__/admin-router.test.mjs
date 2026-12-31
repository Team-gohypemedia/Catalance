// Part A: admin-router.js with a fake Prisma, a memory settings store and a fake auth middleware.
// The app listens on 127.0.0.1 only (no outside network, no database, no .env).
// Run from backend/: node --test src/modules/whatsapp-agent/sales/__tests__/admin-router.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createSalesAdminRouter } from "../admin-router.js";
import { createMemorySettingsStore, DEFAULT_SETTINGS } from "../settings.js";

const LEADS = [
  { id: "l1", phone: "919811111111", stage: "options", displayName: "Priya Sharma", ctwaClid: "clid-1", referral: null, brief: { services: ["website"], business: "restaurant", businessText: "cafe", businessName: "Brew Point" }, amount: 23000, lastInboundAt: new Date("2026-12-23T10:00:00Z"), lastOutboundAt: new Date("2026-12-23T10:00:05Z"), updatedAt: new Date("2026-12-23T10:00:05Z") },
  { id: "l2", phone: "919822222222", stage: "paid", displayName: null, ctwaClid: null, referral: null, brief: { services: ["logo"] }, amount: 3000, lastInboundAt: null, lastOutboundAt: null, updatedAt: new Date("2026-12-22T10:00:00Z") },
];

const createFakePrisma = () => {
  const calls = { findMany: [], count: [], events: [] };
  return {
    calls,
    whatsAppLead: {
      async findMany(args) {
        calls.findMany.push(args);
        let rows = [...LEADS];
        if (typeof args.where?.stage === "string") rows = rows.filter((l) => l.stage === args.where.stage);
        return rows.slice(0, args.take);
      },
      async count(args) {
        calls.count.push(args);
        return typeof args.where?.stage === "string" ? LEADS.filter((l) => l.stage === args.where.stage).length : LEADS.length;
      },
      async findUnique({ where }) {
        return LEADS.find((l) => l.id === where.id) || null;
      },
    },
    whatsAppLeadEvent: {
      async findMany(args) {
        calls.events.push(args);
        return [{ id: "e1", leadId: args.where.leadId, type: "talk_to_expert", data: {}, createdAt: new Date() }];
      },
    },
    whatsAppPrepayment: { async findMany() { return []; } },
  };
};

const startApp = async ({ admin = true, prisma = createFakePrisma(), settings = createMemorySettingsStore(), archivedPhones } = {}) => {
  const app = express();
  const fakeAuth = (req, _res, next) => {
    if (!admin) {
      const error = new Error("Access denied: Admin privileges required.");
      error.statusCode = 403;
      return next(error);
    }
    req.user = { id: "admin1", role: "ADMIN" };
    return next();
  };
  app.use(express.json());
  app.use("/admin", createSalesAdminRouter({ getPrisma: async () => prisma, getSettings: () => settings, auth: [fakeAuth], ...(archivedPhones ? { archivedPhones } : {}) }));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/admin`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  return { call, prisma, settings, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("admin router: non-admins are refused", async () => {
  const app = await startApp({ admin: false });
  try {
    const res = await app.call("GET", "/settings");
    assert.equal(res.status, 403);
  } finally {
    await app.close();
  }
});

test("GET /settings returns settings, defaults and the price preview", async () => {
  const app = await startApp();
  try {
    const res = await app.call("GET", "/settings");
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.json.data.settings).sort(), Object.keys(DEFAULT_SETTINGS).sort());
    assert.equal(res.json.data.defaults.talk_to_expert.number, "918447788703");
    assert.deepEqual(res.json.data.preview.web_business, { basic: 12000, recommended: 23000 });
  } finally {
    await app.close();
  }
});

test("PUT /settings/:key saves a valid value, 400 with errors for a bad one, reset restores", async () => {
  const app = await startApp();
  try {
    const ok = await app.call("PUT", "/settings/talk_to_expert", { value: { number: "+91 99999 88888", alertEmails: ["ops@example.com"] } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.key, "talk_to_expert");
    assert.equal(ok.json.data.value.number, "919999988888");
    assert.equal((await app.settings.get("talk_to_expert")).number, "919999988888");

    const bad = await app.call("PUT", "/settings/talk_to_expert", { value: { alertEmails: ["nope"] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.message, "Validation failed");
    assert.equal(bad.json.errors[0].path, "alertEmails.0");

    const missing = await app.call("PUT", "/settings/flow", { nothing: true });
    assert.equal(missing.status, 400);
    const unknown = await app.call("PUT", "/settings/hack", { value: {} });
    assert.equal(unknown.status, 400);

    const table = await app.call("PUT", "/settings/price_table", {
      value: { rows: [{ id: "web_business", service: "website", scenario: "Business website", low: 10000, high: 25000, unit: "one_time", time: "2 to 3 weeks", basic: 14000 }] },
    });
    assert.equal(table.status, 200);
    assert.deepEqual(table.json.data.preview.web_business, { basic: 14000, recommended: 23000 });

    const reset = await app.call("POST", "/settings/talk_to_expert/reset");
    assert.equal(reset.status, 200);
    assert.equal(reset.json.data.value.number, "918447788703");
    assert.equal((await app.call("POST", "/settings/hack/reset")).status, 400);
  } finally {
    await app.close();
  }
});

test("GET /leads: filters by stage and q, caps the limit at 200", async () => {
  const app = await startApp();
  try {
    const all = await app.call("GET", "/leads");
    assert.equal(all.status, 200);
    assert.equal(all.json.data.leads.length, 2);
    assert.equal(all.json.data.total, 2);
    const first = all.json.data.leads[0];
    assert.equal(first.adClick, true);
    assert.equal(first.businessName, "Brew Point");
    assert.deepEqual(first.services, ["website"]);
    assert.equal(first.lastMessageAt, "2026-12-23T10:00:05.000Z");
    assert.equal(all.json.data.leads[1].adClick, false);
    assert.equal(app.prisma.calls.findMany.at(-1).take, 50);

    const paid = await app.call("GET", "/leads?stage=paid&limit=5000");
    assert.deepEqual(paid.json.data.leads.map((l) => l.id), ["l2"]);
    const args = app.prisma.calls.findMany.at(-1);
    assert.equal(args.take, 200);
    assert.equal(args.where.stage, "paid");
    assert.deepEqual(args.orderBy, { updatedAt: "desc" });

    await app.call("GET", "/leads?stage=paid,sent&q=%2B91%2098111");
    const search = app.prisma.calls.findMany.at(-1).where;
    assert.deepEqual(search.stage, { in: ["paid", "sent"] });
    assert.deepEqual(search.OR[0], { phone: { contains: "9198111" } });
    assert.ok(search.OR.some((c) => c.displayName?.contains === "+91 98111"));

    await app.call("GET", "/leads?q=Brew");
    const byName = app.prisma.calls.findMany.at(-1).where;
    assert.ok(byName.OR.some((c) => c.brief?.path?.[0] === "businessName" && c.brief.string_contains === "Brew"));
    assert.ok(byName.OR.some((c) => c.brief?.path?.[0] === "businessText" && c.brief.string_contains === "brew"));
    assert.ok(!byName.OR.some((c) => c.phone));
  } finally {
    await app.close();
  }
});

test("GET /leads (round 4): archived chats are hidden; ?archived=1 lists only them", async () => {
  const app = await startApp({ archivedPhones: async () => ["919822222222", "9822222222"] });
  try {
    await app.call("GET", "/leads");
    assert.deepEqual(app.prisma.calls.findMany.at(-1).where.phone, { notIn: ["919822222222", "9822222222"] });
    assert.deepEqual(app.prisma.calls.count.at(-1).where.phone, { notIn: ["919822222222", "9822222222"] }, "not counted either");
    await app.call("GET", "/leads?archived=1&stage=paid");
    const where = app.prisma.calls.findMany.at(-1).where;
    assert.deepEqual(where.phone, { in: ["919822222222", "9822222222"] });
    assert.equal(where.stage, "paid");
  } finally {
    await app.close();
  }
  const none = await startApp({ archivedPhones: async () => { throw new Error("down"); } });
  try {
    const res = await none.call("GET", "/leads");
    assert.equal(res.status, 200, "the list still works when the archive can't be read");
    assert.equal(none.prisma.calls.findMany.at(-1).where.phone, undefined);
  } finally {
    await none.close();
  }
});

test("GET /leads/:id returns the lead and its last 100 events; 404 when missing", async () => {
  const app = await startApp();
  try {
    const res = await app.call("GET", "/leads/l1");
    assert.equal(res.status, 200);
    assert.equal(res.json.data.lead.id, "l1");
    assert.equal(res.json.data.events[0].type, "talk_to_expert");
    const args = app.prisma.calls.events.at(-1);
    assert.deepEqual(args, { where: { leadId: "l1" }, orderBy: { createdAt: "desc" }, take: 100 });
    assert.equal((await app.call("GET", "/leads/none")).status, 404);
  } finally {
    await app.close();
  }
});

test("no database: 503", async () => {
  const app = await startApp({ prisma: {} });
  try {
    assert.equal((await app.call("GET", "/leads")).status, 503);
  } finally {
    await app.close();
  }
});
