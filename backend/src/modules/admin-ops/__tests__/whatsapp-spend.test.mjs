// round 8 (P3): WhatsApp spend = template sends only, by template and category, per day. Replies in the 24 hour
// window are free; catalance_notification is Marketing; Meta's category and billing flag win when known.
// Fake messages and a fake fetch: nothing leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SPEND_SETTINGS,
  buildWhatsappSpend,
  clearMetaCategoryCacheForTesting,
  fetchMetaPricing,
  istDayKey,
  isTemplateSend,
  loadMetaTemplateCategories,
  metaCategoryMap,
  normalizeSpendSettings,
  resolveTemplateCategory,
  spendView,
  templateNameOf,
} from "../whatsapp-spend/whatsapp-spend.js";

const BIZ = "910000000009";
const LEAD = "910000000001";
const at = (iso) => new Date(iso);
let n = 0;
const out = (createdAt, fields = {}) => ({ id: `m${(n += 1)}`, direction: "OUTBOUND", fromPhone: BIZ, toPhone: LEAD, createdAt: at(createdAt), messageType: "text", rawPayload: {}, ...fields });
const inbound = (createdAt, phone = LEAD) => ({ id: `m${(n += 1)}`, direction: "INBOUND", fromPhone: phone, toPhone: BIZ, createdAt: at(createdAt), messageType: "text" });

test("settings: today's rates by default, catalance_notification is Marketing, bad values fall back", () => {
  const clean = normalizeSpendSettings(null);
  assert.deepEqual(clean.rates, { marketing: 0.75, utility: 0.3, authentication: 0.15 });
  assert.deepEqual(clean.templates, { catalance_notification: "marketing" });
  assert.equal(clean.freeUtilityInWindow, true);
  const edited = normalizeSpendSettings({ rates: { marketing: "0.86", utility: -1, authentication: "" }, templates: { " Catalance_Notification_V2 ": "UTILITY", "bad name!": "marketing", x: "promo" }, freeUtilityInWindow: false });
  assert.deepEqual(edited.rates, { marketing: 0.86, utility: 0.3, authentication: 0.15 });
  assert.deepEqual(edited.templates, { catalance_notification_v2: "utility" });
  assert.equal(edited.freeUtilityInWindow, false);
  assert.deepEqual(normalizeSpendSettings({ templates: {} }).templates, {}, "the admin may clear the list");
});

test("which messages are templates, their names and their categories", () => {
  assert.equal(isTemplateSend(out("2027-01-01T05:00:00Z", { messageType: "notification" })), true);
  assert.equal(isTemplateSend(out("2027-01-01T05:00:00Z", { messageType: "otp" })), true);
  assert.equal(isTemplateSend(out("2027-01-01T05:00:00Z", { messageType: "interactive" })), false, "a bot reply with buttons is a session message");
  assert.equal(isTemplateSend(inbound("2027-01-01T05:00:00Z")), false);
  assert.deepEqual(templateNameOf(out("x", { messageType: "notification", rawPayload: { template: "catalance_notification" } })), { name: "catalance_notification", saved: true });
  assert.deepEqual(templateNameOf(out("x", { messageType: "notification" }), { defaultNotificationTemplate: "catalance_notification_v2" }), { name: "catalance_notification_v2", saved: false });
  assert.deepEqual(templateNameOf(out("x", { messageType: "otp" }), { otpTemplateName: "login_code" }), { name: "login_code", saved: false });
  const settings = normalizeSpendSettings(null);
  const meta = metaCategoryMap([{ name: "catalance_notification_v2", category: "UTILITY" }, { name: "promo_jan", category: "MARKETING" }]);
  assert.deepEqual(resolveTemplateCategory({ name: "promo_jan", metaCategories: meta, settings }), { category: "marketing", source: "meta" });
  assert.deepEqual(resolveTemplateCategory({ name: "catalance_notification", metaCategories: meta, settings }), { category: "marketing", source: "admin" });
  assert.deepEqual(resolveTemplateCategory({ name: "catalance_notification", settings }), { category: "marketing", source: "admin" });
  assert.deepEqual(resolveTemplateCategory({ name: "other", messageType: "otp", settings }), { category: "authentication", source: "default" });
  assert.deepEqual(resolveTemplateCategory({ name: "other", settings }), { category: "utility", source: "default" });
});

test("replies inside the 24 hour window are free; only template sends cost money", () => {
  const messages = [
    inbound("2027-01-01T04:00:00Z"),
    out("2027-01-01T04:01:00Z", { messageType: "text" }),
    out("2027-01-01T04:02:00Z", { messageType: "interactive" }),
    out("2027-01-01T04:03:00Z", { messageType: "image" }),
  ];
  const spend = buildWhatsappSpend({ messages });
  assert.equal(spend.totals.costInr, 0);
  assert.equal(spend.totals.templateSends, 0);
  assert.equal(spend.totals.freeReplies, 3);
  assert.equal(spend.perMessage.get(messages[1].id).free, "session");
  assert.deepEqual(spend.byDay, []);
});

test("by template and category, per day (India time): marketing always paid, utility free while the chat is open", () => {
  const messages = [
    out("2027-01-01T20:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification" } }), // 2 Jan in India
    out("2027-01-02T05:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification" } }),
    out("2027-01-02T05:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification_v2" }, toPhone: "910000000002" }),
    inbound("2027-01-02T06:00:00Z"),
    out("2027-01-02T07:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification_v2" } }), // chat open: free
    out("2027-01-02T07:30:00Z", { messageType: "otp", rawPayload: { template: "login_code" } }),
  ];
  const spend = buildWhatsappSpend({ messages });
  assert.equal(istDayKey(messages[0].createdAt), "2027-01-02");
  assert.equal(spend.totals.templateSends, 5);
  assert.equal(spend.totals.paid, 4);
  assert.equal(spend.totals.free, 1);
  assert.equal(spend.totals.costInr, 0.75 * 2 + 0.3 + 0.15);
  assert.equal(spend.perMessage.get(messages[4].id).free, "open_chat");
  const marketing = spend.byTemplate.find((row) => row.template === "catalance_notification");
  assert.deepEqual({ category: marketing.category, sends: marketing.sends, paid: marketing.paid, costInr: marketing.costInr }, { category: "marketing", sends: 2, paid: 2, costInr: 1.5 });
  const utility = spend.byTemplate.find((row) => row.template === "catalance_notification_v2");
  assert.deepEqual({ sends: utility.sends, paid: utility.paid, free: utility.free, costInr: utility.costInr }, { sends: 2, paid: 1, free: 1, costInr: 0.3 });
  assert.equal(spend.byDay.length, 1);
  assert.equal(spend.byDay[0].date, "2027-01-02");
  assert.equal(spend.byDay[0].rows.length, 3);
  assert.equal(spend.byCategory.find((row) => row.category === "authentication").costInr, 0.15);
});

test("the open-chat rule looks 24 hours back, also before the period; the admin can switch it off", () => {
  const send = out("2027-01-02T01:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification_v2" } });
  const earlier = [inbound("2027-01-01T20:00:00Z")];
  assert.equal(buildWhatsappSpend({ messages: [send], earlierInbound: earlier }).totals.costInr, 0);
  assert.equal(buildWhatsappSpend({ messages: [send] }).totals.costInr, 0.3, "nobody wrote: paid");
  assert.equal(buildWhatsappSpend({ messages: [send], earlierInbound: [inbound("2026-12-31T20:00:00Z")] }).totals.costInr, 0.3, "more than 24 hours ago: paid");
  assert.equal(buildWhatsappSpend({ messages: [send], earlierInbound: earlier, settings: { freeUtilityInWindow: false } }).totals.costInr, 0.3);
});

test("Meta's billing flag on a message wins; older rows without a template name are marked", () => {
  const messages = [
    out("2027-01-02T05:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification_v2", pricing: { billable: true, category: "marketing" } } }),
    out("2027-01-02T05:00:00Z", { messageType: "notification", rawPayload: { template: "catalance_notification", pricing: { billable: false, category: "utility" } } }),
    out("2027-01-02T05:00:00Z", { messageType: "notification" }),
  ];
  const spend = buildWhatsappSpend({ messages, defaultNotificationTemplate: "catalance_notification_v2", settings: { rates: { marketing: 1 } } });
  assert.equal(spend.perMessage.get(messages[0].id).category, "marketing");
  assert.equal(spend.perMessage.get(messages[0].id).costInr, 1);
  assert.equal(spend.perMessage.get(messages[1].id).free, "meta");
  assert.equal(spend.metaFlagged, 2);
  assert.equal(spend.unsavedNames, 1);
  const view = spendView(spend, { metaTemplates: { ok: false, error: "no id" } });
  assert.match(view.label, /^Estimate from template sends \(2 of 3 use Meta's own billing flag\)$/);
  assert.match(view.categoriesNote, /no id/);
  assert.equal(view.perMessage, undefined, "the page gets plain data");
  assert.equal(spendView(buildWhatsappSpend({ messages: [] })).label, "Estimate from template sends");
});

test("Meta's template categories: read once and cached; a failure is a plain sentence", async () => {
  clearMetaCategoryCacheForTesting();
  let calls = 0;
  const list = async () => {
    calls += 1;
    return { ok: true, templates: [{ name: "catalance_notification", category: "MARKETING" }, { name: "catalance_notification_v2", category: "UTILITY" }] };
  };
  const first = await loadMetaTemplateCategories({ list });
  await loadMetaTemplateCategories({ list });
  assert.equal(calls, 1);
  assert.equal(first.map.get("catalance_notification"), "marketing");
  clearMetaCategoryCacheForTesting();
  const failed = await loadMetaTemplateCategories({ list: async () => ({ ok: false, error: "Set WHATSAPP_WABA_ID." }) });
  assert.deepEqual([failed.ok, failed.map, failed.error], [false, null, "Set WHATSAPP_WABA_ID."]);
  clearMetaCategoryCacheForTesting();
  const slow = await loadMetaTemplateCategories({ list: () => new Promise(() => {}), timeoutMs: 10 });
  assert.equal(slow.ok, false);
  clearMetaCategoryCacheForTesting();
});

test("Meta's own numbers: daily points by category; the token goes only in the header and never in an answer", async () => {
  const token = "EAAG-test-token-1234567890";
  let seen = null;
  const fetchImpl = async (url, options) => {
    seen = { url, auth: options.headers.Authorization };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        currency: "inr",
        pricing_analytics: {
          data: [
            {
              data_points: [
                { start: Date.UTC(2027, 0, 1, 18, 30) / 1000, pricing_category: "MARKETING", pricing_type: "REGULAR", volume: 10, cost: 8.6 },
                { start: Date.UTC(2027, 0, 1, 18, 30) / 1000, pricing_category: "UTILITY", pricing_type: "FREE_CUSTOMER_SERVICE", volume: 4, cost: 0 },
              ],
            },
          ],
        },
      }),
    };
  };
  const result = await fetchMetaPricing({ wabaId: "1234567890", accessToken: token, startMs: Date.UTC(2027, 0, 1), endMs: Date.UTC(2027, 0, 3), fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.currency, "INR");
  assert.equal(result.totalCost, 8.6);
  assert.deepEqual(result.days[0], { date: "2027-01-02", category: "marketing", type: "regular", volume: 10, cost: 8.6 });
  assert.equal(seen.auth, `Bearer ${token}`);
  assert.doesNotMatch(seen.url, new RegExp(token));
  assert.match(decodeURIComponent(seen.url), /pricing_analytics\.start\(\d+\)\.end\(\d+\)\.granularity\(DAILY\)/);

  const refused = await fetchMetaPricing({ wabaId: "1234567890", accessToken: token, startMs: 1, endMs: 86_400_000, fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: { code: 200, message: `bad ${token}` } }) }) });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /whatsapp_business_management/);
  assert.doesNotMatch(JSON.stringify(refused), new RegExp(token));
  assert.equal((await fetchMetaPricing({ wabaId: "", accessToken: token, startMs: 1, endMs: 2 })).reason, "no_waba");
  assert.equal((await fetchMetaPricing({ wabaId: "1234567890", accessToken: "", startMs: 1, endMs: 2 })).reason, "no_token");
  assert.equal((await fetchMetaPricing({ wabaId: "1234567890", accessToken: token, startMs: 1, endMs: 86_400_000, fetchImpl: async () => { throw new Error(token); } })).reason, "network");
});

test("defaults stay frozen", () => {
  assert.throws(() => {
    "use strict";
    DEFAULT_SPEND_SETTINGS.rates.marketing = 9;
  });
});
