// round 8 (P3): WhatsApp Analytics counts only what Meta charges: template sends by template and category, per
// day. Cata's replies inside the 24 hour window are free; catalance_notification is Marketing. The Prisma client
// is a fake (module hook) and Meta is never called.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

// NODE_ENV=test: env.js looks for .env.test (there is none) and then loads .env WITHOUT overriding these, so the
// database address and the WhatsApp account stay empty here. Prisma is a fake anyway.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://nobody:nothing@127.0.0.1:1/none";
process.env.WHATSAPP_WABA_ID = "";
process.env.WHATSAPP_ACCESS_TOKEN = "";

const STUB = "stub:whatsapp-analytics/prisma";
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (/\/src\/lib\/prisma\.js$/.test(resolved.url)) return { url: STUB, shortCircuit: true };
    return resolved;
  },
  load(url, context, nextLoad) {
    if (url === STUB) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__analyticsPrisma?.[key] }); export default prisma;",
      };
    }
    return nextLoad(url, context);
  },
});

const srcHref = new URL("../../", import.meta.url).href;
const spendModule = await import(new URL("modules/admin-ops/whatsapp-spend/whatsapp-spend.js", srcHref).href);
const { getWhatsappAnalytics } = await import(new URL("controllers/adminWhatsapp.controller.js", srcHref).href);

const BIZ = "910000000009";
const LEAD = "910000000001";
const minutesAgo = (m) => new Date(Date.now() - m * 60 * 1000);

test("spend: template sends only, by template and category; replies in the window are free", async () => {
  spendModule.setWhatsappSpendSettingsStoreForTesting({ current: async () => spendModule.normalizeSpendSettings(null) });
  spendModule.clearMetaCategoryCacheForTesting();
  await spendModule.loadMetaTemplateCategories({ list: async () => ({ ok: false, error: "Set WHATSAPP_WABA_ID." }) });

  const messages = [
    { id: "i1", direction: "INBOUND", fromPhone: LEAD, toPhone: BIZ, messageType: "text", body: "hi", status: "RECEIVED", createdAt: minutesAgo(50) },
    { id: "o1", direction: "OUTBOUND", fromPhone: BIZ, toPhone: LEAD, messageType: "text", body: "Sure, here is our offer with a discount", status: "SENT", createdAt: minutesAgo(49), rawPayload: { source: "whatsapp_agent" } },
    { id: "o2", direction: "OUTBOUND", fromPhone: BIZ, toPhone: LEAD, messageType: "interactive", body: "Pick one", status: "SENT", createdAt: minutesAgo(48), rawPayload: {} },
    { id: "o3", direction: "OUTBOUND", fromPhone: BIZ, toPhone: "910000000002", messageType: "notification", body: "[Update]: x", status: "DELIVERED", createdAt: minutesAgo(30), rawPayload: { template: "catalance_notification" } },
    { id: "o4", direction: "OUTBOUND", fromPhone: BIZ, toPhone: LEAD, messageType: "notification", body: "[Update]: y", status: "DELIVERED", createdAt: minutesAgo(20), rawPayload: { template: "catalance_notification_v2" } },
  ];
  globalThis.__analyticsPrisma = {
    whatsAppMessage: {
      findMany: async ({ where } = {}) => (where?.direction === "INBOUND" ? [] : messages),
    },
    user: { findMany: async () => [] },
  };
  let payload = null;
  let failure = null;
  await getWhatsappAnalytics({ query: { timeframe: "7d" } }, { json: (body) => (payload = body), status() { return this; } }, (error) => (failure = error));
  assert.equal(failure, null);
  const data = payload.data;
  assert.equal(data.summary.totalCostInr, 0.75, "one marketing template; the utility one went while the chat was open; replies are free");
  assert.equal(data.categoryStats.text.count, 2);
  assert.equal(data.categoryStats.text.costInr, 0);
  assert.equal(data.categoryStats.text.rateInr, 0);
  assert.equal(data.categoryStats.marketing.count, 1, "the 'offer / discount' reply is no longer counted as marketing");
  assert.equal(data.categoryStats.notification.count, 1);
  assert.equal(data.spend.label, "Estimate from template sends");
  assert.deepEqual(
    data.spend.byTemplate.map((row) => [row.template, row.category, row.sends, row.paid, row.costInr]),
    [
      ["catalance_notification", "marketing", 1, 1, 0.75],
      ["catalance_notification_v2", "utility", 1, 0, 0],
    ]
  );
  assert.equal(data.spend.byDay.length >= 1, true);
  assert.match(data.spend.categoriesNote, /Set WHATSAPP_WABA_ID/);
  const log = data.logs.find((entry) => entry.id === "o3");
  assert.equal(log.template, "catalance_notification");
  assert.equal(log.paidCategory, "marketing");
  assert.equal(log.costInr, 0.75);
  assert.equal(data.logs.find((entry) => entry.id === "o1").costInr, 0);
  spendModule.setWhatsappSpendSettingsStoreForTesting(null);
  spendModule.clearMetaCategoryCacheForTesting();
});
