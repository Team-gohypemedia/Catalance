// Part A: pricing.js (pure). Run from backend/: node --test src/modules/whatsapp-agent/sales/__tests__/pricing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOptions,
  findRow,
  formatPrice,
  formatRange,
  formatRangeHigh,
  formatRupees,
  gstOf,
  installments,
  pickRow,
  roundNice,
  rowPrices,
  rowsFor,
  serviceRange,
  smallerScope,
  tablePrices,
} from "../pricing.js";
import { DEFAULT_PRICE_ROWS, GST_RATE } from "../constants.js";
import { DEFAULT_SETTINGS } from "../settings.js";

const table = DEFAULT_SETTINGS.price_table;
const row = (id) => findRow(table, id);

test("default table: every row gives sane options (nice numbers, basic < recommended, inside the row)", () => {
  assert.equal(table.rows.length, DEFAULT_PRICE_ROWS.length);
  for (const r of table.rows) {
    const o = buildOptions(table, { row: r });
    const { basic, recommended } = { basic: o.basic.price, recommended: o.recommended.price };
    assert.ok(Number.isInteger(basic) && Number.isInteger(recommended), r.id);
    assert.ok(basic < recommended, `${r.id}: ${basic} < ${recommended}`);
    assert.ok(basic >= r.low && recommended <= r.high, `${r.id} inside ${r.low}..${r.high}`);
    assert.equal(basic % 500, 0, `${r.id} basic is a nice number`);
    assert.equal(recommended % 500, 0, `${r.id} recommended is a nice number`);
    // Basic near the low end, Recommended near the top.
    assert.ok(basic - r.low <= (r.high - r.low) * 0.3, `${r.id} basic near low`);
    assert.ok(r.high - recommended <= (r.high - r.low) * 0.3, `${r.id} recommended near high`);
    assert.deepEqual(o.recommendedBudget, { low: basic, high: recommended });
    assert.equal(o.rowId, r.id);
    assert.equal(o.unit, r.unit);
    assert.equal(o.time, r.time);
    assert.deepEqual(o.range, { low: r.low, high: r.high, openEnded: Boolean(r.openEnded) });
    assert.equal(o.budgetTooLow, false);
    assert.equal(o.smaller, null);
    assert.equal(o.parts, null);
    assert.equal(o.total, null);
    assert.equal(o.gstRate, GST_RATE);
  }
});

test("business website: Basic ₹12,000, Recommended ₹23,000", () => {
  const o = buildOptions(table, { row: row("web_business") });
  assert.equal(o.basic.price, 12000);
  assert.equal(o.recommended.price, 23000);
  assert.equal(o.scenario, "Business website, 5 to 8 pages");
  assert.equal(o.service, "website");
  assert.equal(o.salesService, "website");
  assert.equal(buildOptions(table, { row: row("brand_logo") }).salesService, "logo");
});

test("roundNice: nearest ₹500 below ₹20,000, nearest ₹1,000 above, ties round down", () => {
  assert.equal(roundNice(12250), 12000);
  assert.equal(roundNice(12251), 12500);
  assert.equal(roundNice(18750), 18500);
  assert.equal(roundNice(22750), 23000);
  assert.equal(roundNice(20250), 20000);
  assert.equal(roundNice(4700), 4500);
  assert.equal(roundNice(0), 0);
  assert.equal(roundNice(-5), 0);
});

test("admin basic/recommended win over the computed prices", () => {
  const custom = { ...row("web_business"), basic: 14000, recommended: 18000 };
  assert.deepEqual(rowPrices(custom), { basic: 14000, recommended: 18000 });
  const onlyBasic = { ...row("web_business"), basic: 15000 };
  assert.deepEqual(rowPrices(onlyBasic), { basic: 15000, recommended: 23000 });
  const tooHighBasic = { ...row("web_business"), basic: 24000 };
  const p = rowPrices(tooHighBasic);
  assert.equal(p.basic, 24000);
  assert.equal(p.recommended, 25000);
});

test("narrow rows still give basic < recommended inside the row", () => {
  const narrow = { id: "x", service: "website", scenario: "x", low: 1000, high: 1200, unit: "one_time", time: "" };
  const p = rowPrices(narrow);
  assert.ok(p.basic < p.recommended && p.basic >= 1000 && p.recommended <= 1200, JSON.stringify(p));
  const flat = { ...narrow, high: 1000 };
  assert.deepEqual(rowPrices(flat), { basic: 1000, recommended: 1000 });
});

test("budget inside the row: both options fit the budget", () => {
  const r = row("web_business");
  for (const budget of [25000, 20000, 15300, 15000, 12000, 10500]) {
    const o = buildOptions(table, { row: r, budget });
    assert.ok(o.basic.price <= budget && o.recommended.price <= budget, `budget ${budget}: ${o.basic.price}/${o.recommended.price}`);
    assert.ok(o.basic.price < o.recommended.price || o.recommended.price === r.low, `budget ${budget}`);
    assert.ok(o.basic.price >= r.low, `budget ${budget} basic ≥ low`);
    assert.equal(o.budgetTooLow, false);
  }
  const at15 = buildOptions(table, { row: r, budget: 15000 });
  assert.equal(at15.basic.price, 12000);
  assert.equal(at15.recommended.price, 15000);
  assert.deepEqual(at15.recommendedBudget, { low: 12000, high: 15000 });
  // A budget above the row never raises the price.
  const big = buildOptions(table, { row: r, budget: 90000 });
  assert.equal(big.recommended.price, 23000);
});

test("budget below the row: budgetTooLow + nearest smaller scope at their number", () => {
  const o = buildOptions(table, { row: row("web_business"), budget: 8000 });
  assert.equal(o.budgetTooLow, true);
  assert.deepEqual(
    { rowId: o.smaller.rowId, price: o.smaller.price, scenario: o.smaller.scenario, time: o.smaller.time },
    { rowId: "web_landing", price: 8000, scenario: "Landing page or 1 page site", time: "5 to 7 days" },
  );
  // A food ordering system for ₹5,000: no store fits, and a store never becomes a landing page.
  const food = buildOptions(table, { row: row("store_custom"), budget: 5000 });
  assert.equal(food.budgetTooLow, true);
  assert.equal(food.smaller, null);
  // Store with ₹20,000: the Shopify row fits.
  const store = buildOptions(table, { row: row("store_custom"), budget: 20000 });
  assert.equal(store.smaller.rowId, "store_basic");
  assert.equal(store.smaller.price, 20000);
  // Two platforms with one platform's budget.
  assert.equal(buildOptions(table, { row: row("app_both"), budget: 60000 }).smaller.rowId, "app_one");
  // The smaller price never exceeds that row's Recommended.
  const landing = buildOptions(table, { row: row("web_business"), budget: 9900 });
  assert.equal(landing.smaller.price, 9000);
});

test("budget below everything: smaller is null", () => {
  const o = buildOptions(table, { row: row("web_business"), budget: 3000 });
  assert.equal(o.budgetTooLow, true);
  assert.equal(o.smaller, null);
  const logo = buildOptions(table, { row: row("brand_logo"), budget: 1000 });
  assert.equal(logo.budgetTooLow, true);
  assert.equal(logo.smaller, null);
});

test("two services: one option each plus the total", () => {
  const o = buildOptions(table, { row: row("web_business"), rows2: [{ service: "seo", row: row("seo_local") }] });
  assert.equal(o.parts.length, 2);
  assert.deepEqual(o.parts.map((p) => [p.service, p.rowId, p.price, p.unit]), [
    ["website", "web_business", 23000, "one_time"],
    ["seo", "seo_local", 9000, "month"],
  ]);
  assert.equal(o.total, 32000);
  assert.deepEqual(o.totalByUnit, { one_time: 23000, month: 9000 });
  // rows2 may also list both services; the primary is not doubled.
  const both = buildOptions(table, {
    row: row("web_business"),
    rows2: [{ service: "website", row: row("web_business") }, { service: "seo", row: row("seo_local") }],
  });
  assert.equal(both.parts.length, 2);
  assert.equal(both.total, 32000);
  // A budget that does not fit both Recommended prices → Basic of each.
  const tight = buildOptions(table, { row: row("web_business"), budget: 20000, rows2: [{ service: "seo", row: row("seo_local") }] });
  assert.deepEqual(tight.parts.map((p) => p.price), [12000, 5500]);
  assert.equal(tight.total, 17500);
  assert.equal(tight.budgetTooLow, false);
  const tooTight = buildOptions(table, { row: row("web_business"), budget: 10000, rows2: [{ service: "seo", row: row("seo_local") }] });
  assert.equal(tooTight.budgetTooLow, true);
});

test("smallerScope: their number buys the must-haves of the same row or a cheaper scope, never below a row", () => {
  const r = row("web_business");
  assert.deepEqual(smallerScope(table, { row: r, target: 15000 }), {
    rowId: "web_business", scenario: r.scenario, price: 15000, time: r.time, unit: "one_time", service: "website", sameRow: true,
  });
  const landing = smallerScope(table, { row: r, target: 9000 });
  assert.equal(landing.rowId, "web_landing");
  assert.equal(landing.price, 9000);
  // Nothing of the same service fits ₹3,000: the same row's Basic is the smaller start.
  const start = smallerScope(table, { row: r, target: 3000 });
  assert.deepEqual([start.rowId, start.price, start.sameRow], ["web_business", 12000, true]);
  // No number: the next cheaper scope at its Recommended price.
  const next = smallerScope(table, { row: r });
  assert.equal(next.rowId, "web_landing");
  assert.equal(next.price, 9000);
  // No cheaper row of the same service: the same row's Basic (never another service).
  const landingStart = smallerScope(table, { row: row("web_landing") });
  assert.deepEqual([landingStart.rowId, landingStart.sameRow], ["web_landing", true]);
  // Logo kit → logo; asking for more than Recommended returns Recommended (never more).
  assert.equal(smallerScope(table, { row: row("brand_kit"), target: 5000 }).rowId, "brand_logo");
  assert.equal(smallerScope(table, { row: r, target: 40000 }).price, 23000);
  assert.equal(smallerScope(table, { row: null, target: 1 }), null);
});

test("installments match project-payment-plan.js: part 1 of ₹18,000 = 3,600 + 648 = 4,248", () => {
  const parts = installments(18000);
  assert.deepEqual(parts[0], { part: 1, pct: 20, base: 3600, gst: 648, total: 4248 });
  assert.deepEqual(parts.map((p) => p.pct), [20, 40, 40]);
  assert.equal(parts.reduce((sum, p) => sum + p.base, 0), 18000);
  // Same arithmetic as buildInstallmentAmounts (v1/v3) + Math.round(base * 0.18).
  for (const price of [12000, 12345, 23000, 9999, 1]) {
    const p = installments(price);
    const first = Math.round(price * 0.2);
    const second = Math.round(price * 0.4);
    assert.deepEqual(p.map((x) => x.base), [first, second, Math.max(0, price - first - second)]);
    p.forEach((x) => assert.equal(x.gst, Math.round(x.base * 0.18)));
    p.forEach((x) => assert.equal(x.total, x.base + x.gst));
  }
  assert.equal(gstOf(18000), 3240);
  assert.equal(gstOf(3600), 648);
  assert.equal(gstOf(1001), 180);
});

test("formatting: Indian grouping, lakh in text, a month, open ended +", () => {
  assert.equal(formatRupees(12000), "₹12,000");
  assert.equal(formatRupees(4248), "₹4,248");
  assert.equal(formatRupees(999), "₹999");
  assert.equal(formatRupees(100000), "₹1 lakh");
  assert.equal(formatRupees(150000), "₹1.5 lakh");
  assert.equal(formatRupees(125000), "₹1.25 lakh");
  assert.equal(formatRupees(123456), "₹1,23,456");
  assert.equal(formatRupees(107000), "₹1,07,000");
  assert.equal(formatRupees(1234567), "₹12,34,567");
  assert.equal(formatRupees(20000000), "₹2 crore");
  assert.equal(formatRupees(100000, "hi"), "₹1 लाख");
  assert.equal(formatRupees(100000, "hinglish"), "₹1 lakh");
  assert.equal(formatPrice(10000, "month"), "₹10,000 a month");
  assert.equal(formatPrice(10000, "month", "hi"), "₹10,000 प्रति माह");
  assert.equal(formatPrice(10000, "month", "hinglish"), "₹10,000 har mahine"); // round 6 (R5): not English in Hinglish
  assert.equal(formatPrice(10000, "one_time"), "₹10,000");
  assert.equal(formatRangeHigh({ low: 60000, high: 100000, openEnded: true }), "₹1 lakh+");
  assert.equal(formatRangeHigh({ low: 5000, high: 10000, openEnded: false }), "₹10,000");
  assert.equal(formatRange(serviceRange(table, "website")), "₹5,000 to ₹1 lakh+");
  assert.equal(formatRange(serviceRange(table, "seo")), "₹5,000 to ₹25,000 a month");
});

test("serviceRange: whole service range (spec: websites ₹5,000 to ₹1 lakh+, logos from ₹2,000)", () => {
  assert.deepEqual(serviceRange(table, "website"), { low: 5000, high: 100000, openEnded: true, unit: "one_time", mixedUnits: false });
  assert.equal(serviceRange(table, "logo").low, 2000);
  assert.equal(serviceRange(table, "ads").low, 2000);
  assert.equal(serviceRange(table, "chatbot").low, 15000);
  assert.equal(serviceRange(table, "fix").mixedUnits, true);
  assert.equal(serviceRange(table, "fix").unit, "one_time");
  assert.equal(serviceRange(table, "other"), null);
  assert.equal(rowsFor(table, "logo").length, 2);
  assert.equal(rowsFor(table, "branding").length, 2);
});

test("pickRow: the spec's examples", () => {
  const pick = (input) => pickRow(table, input)?.id;
  assert.equal(pick({ service: "website", brief: { business: "restaurant", businessText: "cafe" }, text: "need a website for my cafe Brew Point in Delhi" }), "web_business");
  assert.equal(pick({ service: "website", text: "cafe website" }), "web_business");
  // Spec fix 5: Shopify / store / sell products = online store, whatever service was guessed before.
  assert.equal(pick({ service: null, text: "Shopify clothing store" }), "store_basic");
  assert.equal(pick({ service: "store", text: "Shopify clothing store" }), "store_basic");
  assert.equal(pick({ service: "website", text: "Shopify clothing store" }), "store_basic");
  assert.equal(pick({ service: "other", text: "I want to sell products online" }), "store_basic");
  // Food ordering: the price table lists "Custom store or food ordering system" → store_custom.
  // When the lead explicitly chose App, it stays an app (one/both platforms decides the row).
  assert.equal(pick({ service: "store", text: "food ordering system" }), "store_custom");
  assert.equal(pick({ service: null, text: "food ordering app" }), "store_custom");
  assert.equal(pick({ service: "website", text: "food ordering website for my dhaba" }), "store_custom");
  assert.equal(pick({ service: "app", text: "food ordering app" }), "app_one");
  assert.equal(pick({ service: "app", text: "food ordering app for android and iphone" }), "app_both");
  assert.equal(pick({ service: "website", text: "redesign my site" }), "web_redesign");
  assert.equal(pick({ service: "logo", text: "logo" }), "brand_logo");
  assert.equal(pick({ service: null, text: "logo for my salon" }), "brand_logo");
});

test("pickRow: keyword and brief rules per service", () => {
  const pick = (input) => pickRow(table, input)?.id;
  assert.equal(pick({ service: "website", text: "I already have a website, can you improve it?" }), "web_redesign");
  assert.equal(pick({ service: "website", brief: { websiteUrl: "https://example.com" } }), "web_redesign");
  assert.equal(pick({ service: "website", text: "premium 3D website with animations" }), "web_premium");
  assert.equal(pick({ service: "website", text: "portal with student login and dashboard" }), "web_portal");
  assert.equal(pick({ service: "website", text: "just a landing page" }), "web_landing");
  assert.equal(pick({ service: "website", text: "1 page site" }), "web_landing");
  // A "Premium" look is taste, not scope.
  assert.equal(pick({ service: "website", brief: { topics: { look: { q: "Which look?", a: "Premium" } } } }), "web_business");
  // round 8 (B3, senior's 2 Jan list 3.3): the product count never moves a store to the custom row.
  assert.equal(pick({ service: "store", text: "around 200 products" }), "store_basic");
  assert.equal(pick({ service: "store", brief: { topics: { product_count: { a: "More than 50" } } } }), "store_basic");
  assert.equal(pick({ service: "store", brief: { topics: { product_count: { a: "Up to 50" } } } }), "store_basic");
  assert.equal(pick({ service: "store", text: "WooCommerce shop" }), "store_basic");
  assert.equal(pick({ service: "app", brief: { topics: { platforms: { a: "Both" } } } }), "app_both");
  assert.equal(pick({ service: "app", brief: { topics: { platforms: { a: "Android" } } } }), "app_one");
  assert.equal(pick({ service: "app", text: "app on play store" }), "app_one");
  assert.equal(pick({ service: "seo" }), "seo_local");
  assert.equal(pick({ service: "seo", text: "full SEO with backlinks, all India" }), "seo_full");
  assert.equal(pick({ service: "seo", text: "show up on Google Maps near me" }), "seo_local");
  assert.equal(pick({ service: "logo", text: "full brand kit with visiting cards" }), "brand_kit");
  assert.equal(pick({ service: "fix", text: "button not working" }), "fix_small");
  assert.equal(pick({ service: "fix", text: "monthly maintenance" }), "fix_maintenance");
  assert.equal(pick({ service: "social" }), "social_monthly");
  assert.equal(pick({ service: "ads" }), "ads_mgmt");
  assert.equal(pick({ service: "chatbot" }), "auto_chatbot");
  assert.equal(pick({ service: null, brief: { services: ["seo"] } }), "seo_local");
  assert.equal(pick({ service: null, text: "I need a website and SEO" }), "web_business");
  assert.equal(pick({ service: null, text: "SEO for my website" }), "seo_local");
  assert.equal(pick({ service: null, text: "my website is not working" }), "fix_small");
  assert.equal(pick({ service: "other", text: "something unusual" }), undefined);
  assert.equal(pickRow(table, { service: "other", text: "something unusual" }), null);
});

test("pickRow works with an admin table (renamed ids found by scenario, missing service → null)", () => {
  const custom = {
    gstRate: 0.18,
    rows: [
      { id: "site_one_page", service: "website", scenario: "Landing page", low: 6000, high: 9000, unit: "one_time", time: "1 week" },
      { id: "site_main", service: "website", scenario: "Company website", low: 12000, high: 30000, unit: "one_time", time: "3 weeks" },
    ],
  };
  assert.equal(pickRow(custom, { service: "website", text: "landing page" }).id, "site_one_page");
  assert.equal(pickRow(custom, { service: "website", text: "website" }).id, "site_one_page"); // first row when the default id is gone
  assert.equal(pickRow(custom, { service: "logo" }), null);
  // Admin rows get generic substitutes (cheaper rows of the same service and unit).
  const o = buildOptions(custom, { row: custom.rows[1], budget: 7000 });
  assert.equal(o.smaller.rowId, "site_one_page");
  assert.equal(o.smaller.price, 7000);
});

test("tablePrices lists every price derivable from the table", () => {
  const prices = tablePrices(table);
  for (const n of [5000, 10000, 12000, 23000, 100000, 2000]) assert.ok(prices.includes(n), String(n));
  assert.ok(!prices.includes(12500));
});
