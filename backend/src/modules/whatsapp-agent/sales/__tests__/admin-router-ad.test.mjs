// admin-router.js: the `ad` details of a lead (from lead.referral, as sales-flow.js cleanReferral stores it).
// Fake Prisma and fake auth, app on 127.0.0.1 only (no outside network, no database, no .env).
// Run from backend/: node --test src/modules/whatsapp-agent/sales/__tests__/admin-router-ad.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { adFromReferral, createSalesAdminRouter } from "../admin-router.js";
import { createMemorySettingsStore } from "../settings.js";

const LONG_BODY = "Get a business website in 2 weeks. ".repeat(10);

const LEADS = [
  {
    id: "ad1",
    phone: "919800000001",
    stage: "options",
    ctwaClid: "clid-1",
    referral: {
      headline: "Website in 2 weeks",
      body: LONG_BODY,
      source_url: "https://fb.me/abc",
      source_id: "120200000000",
      source_type: "ad",
      ctwa_clid: "clid-1",
      image_url: "https://example.com/i.jpg",
    },
    brief: {},
    updatedAt: new Date("2026-12-23T10:00:00Z"),
  },
  { id: "ad2", phone: "919800000002", stage: "hello", ctwaClid: null, referral: { source_id: "1202", source_type: "post" }, brief: {}, updatedAt: new Date("2026-12-22T10:00:00Z") },
  { id: "ad3", phone: "919800000003", stage: "hello", ctwaClid: null, referral: {}, brief: {}, updatedAt: new Date("2026-12-21T10:00:00Z") },
  { id: "ad4", phone: "919800000004", stage: "hello", ctwaClid: null, referral: null, brief: {}, updatedAt: new Date("2026-12-20T10:00:00Z") },
];

const fakePrisma = {
  whatsAppLead: {
    async findMany(args) {
      return LEADS.slice(0, args.take);
    },
    async count() {
      return LEADS.length;
    },
    async findUnique({ where }) {
      return LEADS.find((l) => l.id === where.id) || null;
    },
  },
  whatsAppLeadEvent: { async findMany() { return []; } },
  whatsAppPrepayment: { async findMany() { return []; } },
};

const startApp = async () => {
  const app = express();
  const fakeAuth = (req, _res, next) => {
    req.user = { id: "admin1", role: "ADMIN" };
    next();
  };
  const settings = createMemorySettingsStore();
  app.use("/admin", createSalesAdminRouter({ getPrisma: async () => fakePrisma, getSettings: () => settings, auth: [fakeAuth] }));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/admin`;
  const get = async (path) => {
    const res = await fetch(`${base}${path}`);
    return { status: res.status, json: await res.json() };
  };
  return { get, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("adFromReferral keeps only headline, body (120 chars), sourceUrl, sourceId, sourceType", () => {
  const ad = adFromReferral(LEADS[0].referral);
  assert.deepEqual(Object.keys(ad).sort(), ["body", "headline", "sourceId", "sourceType", "sourceUrl"]);
  assert.equal(ad.headline, "Website in 2 weeks");
  assert.equal(ad.body.length, 120);
  assert.equal(ad.body, LONG_BODY.slice(0, 120));
  assert.equal(ad.sourceUrl, "https://fb.me/abc");
  assert.equal(ad.sourceId, "120200000000");
  assert.equal(ad.sourceType, "ad");

  assert.deepEqual(adFromReferral({ source_id: "1202", source_type: "post" }), {
    headline: null,
    body: null,
    sourceUrl: null,
    sourceId: "1202",
    sourceType: "post",
  });
  assert.equal(adFromReferral(null), null);
  assert.equal(adFromReferral({}), null);
  assert.equal(adFromReferral({ ctwa_clid: "only-a-click-id" }), null);
  assert.equal(adFromReferral("not an object"), null);
  // Body is cut by characters, not UTF-16 units (an emoji is never split in half).
  assert.equal(adFromReferral({ body: "😀".repeat(130) }).body, "😀".repeat(120));
});

test("GET /leads and /leads/:id carry ad and adClick", async () => {
  const app = await startApp();
  try {
    const list = await app.get("/leads");
    assert.equal(list.status, 200);
    const [withAd, noHeadline, emptyReferral, noReferral] = list.json.data.leads;
    assert.equal(withAd.ad.headline, "Website in 2 weeks");
    assert.equal(withAd.ad.body.length, 120);
    assert.equal(withAd.ad.sourceUrl, "https://fb.me/abc");
    assert.equal(withAd.adClick, true);

    assert.equal(noHeadline.ad.headline, null);
    assert.equal(noHeadline.ad.sourceId, "1202");
    assert.equal(noHeadline.adClick, true);

    // A cleared referral is stored as {}: not an ad click.
    assert.equal(emptyReferral.ad, null);
    assert.equal(emptyReferral.adClick, false);
    assert.equal(noReferral.ad, null);
    assert.equal(noReferral.adClick, false);

    const detail = await app.get("/leads/ad1");
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.json.data.lead.ad, withAd.ad);
  } finally {
    await app.close();
  }
});
