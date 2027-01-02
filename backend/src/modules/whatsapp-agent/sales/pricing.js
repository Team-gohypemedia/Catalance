// Prices of the WhatsApp sales flow. Pure functions only (no I/O): every ₹ amount the bot shows is
// a row of the admin price table (`price_table` setting) or computed from it here.
// Contract: CONTRACTS.md section "A" and "Lead options".
//
// `table` = the price_table setting `{ gstRate, rows }` (an array of rows is accepted too; null =
// the default table). Rows: `{ id, service, scenario, low, high, openEnded?, unit, time, basic?, recommended? }`.
//
// Payment parts follow backend/src/modules/projects/project-payment-plan.js (buildInstallmentAmounts
// v1/v3 + Math.round(base * 0.18) per part), so installment 1 here equals what the website charges.

import { ALL_SERVICES, DEFAULT_PRICE_ROWS, GST_RATE, INSTALLMENTS } from "./constants.js";
import { SELLS_ONLINE_RE } from "../../../lib/service-aliases.js"; // round 9

// ------------------------------------------------------------------ table helpers
const toInt = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
};
const toAmount = (value) => Math.max(0, toInt(value) ?? 0);

const tableRows = (table) => {
  if (Array.isArray(table)) return table;
  if (table && Array.isArray(table.rows)) return table.rows;
  return DEFAULT_PRICE_ROWS;
};
const tableGst = (table) => (table && !Array.isArray(table) && Number.isFinite(table.gstRate) ? table.gstRate : GST_RATE);

/** Sales service key ("logo") or price service ("branding") → price service ("branding"). */
export const toPriceService = (service) => {
  const key = String(service || "").trim().toLowerCase();
  if (!key) return null;
  const match = ALL_SERVICES.find((s) => s.key === key);
  if (match) return match.priceService || null;
  return key;
};
/** Price service ("branding") → sales service key ("logo"). */
export const toSalesService = (priceService) => {
  const key = String(priceService || "").trim().toLowerCase();
  if (!key) return null;
  if (ALL_SERVICES.some((s) => s.key === key)) return key;
  return ALL_SERVICES.find((s) => s.priceService === key)?.key || key;
};

export const rowsFor = (table, priceService) => {
  const service = toPriceService(priceService);
  if (!service) return [];
  return tableRows(table).filter((row) => row && row.service === service);
};

export const findRow = (table, rowId) => tableRows(table).find((row) => row && row.id === rowId) || null;

/** Whole service range: "Websites start at ₹5,000 and go up to ₹1 lakh+". */
export const serviceRange = (table, salesServiceKey) => {
  const rows = rowsFor(table, salesServiceKey);
  if (!rows.length) return null;
  const low = Math.min(...rows.map((row) => toAmount(row.low)));
  const high = Math.max(...rows.map((row) => Math.max(toAmount(row.high), toAmount(row.low))));
  const openEnded = rows.some((row) => row.openEnded && Math.max(toAmount(row.high), toAmount(row.low)) === high);
  const cheapest = rows.reduce((best, row) => (toAmount(row.low) < toAmount(best.low) ? row : best), rows[0]);
  const units = new Set(rows.map((row) => row.unit || "one_time"));
  return { low, high, openEnded, unit: cheapest.unit || "one_time", mixedUnits: units.size > 1 };
};

// ------------------------------------------------------------------ rounding and prices
const niceStep = (n) => (n < 20000 ? 500 : 1000);

/** Nearest ₹500 below ₹20,000, nearest ₹1,000 from ₹20,000 (a tie rounds down: cheaper for the lead). */
export const roundNice = (n) => {
  const value = Math.max(0, Number(n) || 0);
  const step = niceStep(value);
  return Math.max(0, Math.ceil(value / step - 0.5) * step);
};

/** Largest nice number ≤ max and ≥ min (falls back to ₹100 steps, then to max itself). */
const niceAtMost = (max, min = 0) => {
  const top = Math.max(0, Math.floor(max));
  for (const step of [niceStep(top), 100]) {
    const value = Math.floor(top / step) * step;
    if (value >= min && value <= top) return value;
  }
  return top;
};

const clampInt = (value, low, high) => Math.min(high, Math.max(low, Math.round(value)));

/** Basic ≈ low + 15% of the range, Recommended ≈ high − 15% (nice numbers, basic < recommended, inside the row). */
export const rowPrices = (row) => {
  const low = toAmount(row?.low);
  const high = Math.max(low, toAmount(row?.high));
  const span = high - low;
  const inRow = (value) => {
    const n = toInt(value);
    return n !== null && n >= low && n <= high ? n : null;
  };
  const fixedBasic = inRow(row?.basic);
  const fixedRecommended = inRow(row?.recommended);
  if (fixedBasic !== null && fixedRecommended !== null && fixedBasic < fixedRecommended) {
    return { basic: fixedBasic, recommended: fixedRecommended };
  }
  if (span === 0) return { basic: low, recommended: high };

  const pick = (raw) => {
    const nice = roundNice(raw);
    if (nice >= low && nice <= high) return nice;
    const fine = Math.round(raw / 100) * 100;
    return clampInt(fine >= low && fine <= high ? fine : raw, low, high);
  };
  let basic = fixedBasic ?? pick(low + 0.15 * span);
  let recommended = fixedRecommended ?? pick(high - 0.15 * span);
  if (basic >= recommended) {
    // Narrow rows: keep the admin's value, move the computed one to the row edge.
    if (fixedBasic !== null) recommended = high;
    else if (fixedRecommended !== null) basic = low;
    else {
      basic = clampInt(Math.round((low + 0.15 * span) / 100) * 100, low, high);
      recommended = clampInt(Math.round((high - 0.15 * span) / 100) * 100, low, high);
      if (basic >= recommended) {
        basic = low;
        recommended = high;
      }
    }
  }
  if (basic >= recommended) {
    basic = low;
    recommended = high;
  }
  return { basic, recommended };
};

// ------------------------------------------------------------------ smaller scopes
// "Nearest smaller scope that fits (e.g. a landing page instead of a full site)", nearest first.
// Only cheaper rows of the same service: an app never becomes a website, a store never a landing
// page, a redesign never a small fix. A row without one offers its own Basic as the smaller start.
const SUBSTITUTES = Object.freeze({
  web_business: ["web_landing"],
  web_premium: ["web_business", "web_landing"],
  web_portal: ["web_business", "web_landing"],
  web_redesign: [],
  store_custom: ["store_basic"],
  store_basic: [],
  app_both: ["app_one"],
  app_one: [],
  seo_full: ["seo_local"],
  brand_kit: ["brand_logo"],
  fix_maintenance: ["fix_small"],
  auto_chatbot: [],
  social_monthly: [],
  ads_mgmt: [],
  seo_local: [],
  brand_logo: [],
  fix_small: [],
  web_landing: [],
});

/** Cheaper rows that are a sensible smaller scope of `row`, nearest (most expensive) first. */
export const substitutesFor = (table, row) => {
  if (!row) return [];
  const rows = tableRows(table);
  const rowLow = toAmount(row.low);
  let candidates;
  if (Object.prototype.hasOwnProperty.call(SUBSTITUTES, row.id)) {
    candidates = SUBSTITUTES[row.id].map((id) => rows.find((r) => r && r.id === id)).filter((r) => r && r.service === row.service);
  } else {
    // A row the admin added: cheaper rows of the same service and unit.
    candidates = rows
      .filter((r) => r && r.id !== row.id && r.service === row.service && (r.unit || "one_time") === (row.unit || "one_time"))
      .sort((a, b) => toAmount(b.low) - toAmount(a.low));
  }
  return candidates.filter((r) => r.id !== row.id && toAmount(r.low) < rowLow);
};

const scopeOf = (row, price) => ({
  rowId: row.id,
  scenario: row.scenario,
  price,
  time: row.time || "",
  unit: row.unit || "one_time",
  service: row.service,
});

/** Nearest smaller row that fits `budget`, priced at their number (never above that row's Recommended). */
const nearestSmaller = (table, row, budget) => {
  for (const candidate of substitutesFor(table, row)) {
    const low = toAmount(candidate.low);
    if (low > budget) continue;
    const { recommended } = rowPrices(candidate);
    const price = Math.min(recommended, niceAtMost(budget, low));
    return scopeOf(candidate, Math.max(low, price));
  }
  return null;
};

/** The same row with only the must-haves, at its Basic price: the smaller start of the same service. */
const sameRowBasic = (row) => ({ ...scopeOf(row, rowPrices(row).basic), sameRow: true });

/**
 * "Can you do it for less?" at their number: the same work with only the must-haves (same row, at
 * their number, never below the row's low) or the nearest cheaper scope of the same service. Never a
 * plain discount. Without a target: the nearest cheaper scope at its Recommended price. With no
 * cheaper row of the same service (or none that fits): the same row's Basic as the smaller start.
 */
export const smallerScope = (table, { row, target = null } = {}) => {
  if (!row) return null;
  const goal = toInt(target);
  if (goal === null || goal <= 0) {
    const next = substitutesFor(table, row)[0];
    return next ? scopeOf(next, rowPrices(next).recommended) : sameRowBasic(row);
  }
  const low = toAmount(row.low);
  if (goal >= low) {
    const { recommended } = rowPrices(row);
    return { ...scopeOf(row, Math.max(low, Math.min(recommended, niceAtMost(goal, low)))), sameRow: true };
  }
  return nearestSmaller(table, row, goal) || sameRowBasic(row);
};

// ------------------------------------------------------------------ options (step 4)
/**
 * The two options for a row (see "Lead options" in CONTRACTS.md).
 * budget: only when the lead volunteered one. rows2: [{ service, row }] for two services (one
 * option each + the total); the primary row is added when it is not in the list.
 */
export const buildOptions = (table, { row, budget = null, rows2 = null } = {}) => {
  if (!row) return null;
  const gstRate = tableGst(table);
  const low = toAmount(row.low);
  const high = Math.max(low, toAmount(row.high));
  let { basic, recommended } = rowPrices(row);
  let budgetTooLow = false;
  let smaller = null;
  const limit = toInt(budget);
  const hasBudget = limit !== null && limit > 0;

  const comboRows = Array.isArray(rows2) ? rows2.filter((item) => item && item.row) : [];
  const parts = [];
  if (comboRows.length) {
    const seen = new Set();
    const list = comboRows.some((item) => item.row.id === row.id) ? comboRows : [{ service: toSalesService(row.service), row }, ...comboRows];
    for (const item of list) {
      if (seen.has(item.row.id)) continue;
      seen.add(item.row.id);
      parts.push(item);
    }
  }

  if (parts.length > 1) {
    // Two services: one option each (Recommended; Basic when that is what fits the budget).
    const priced = parts.map((item) => ({ item, prices: rowPrices(item.row) }));
    const sum = (key) => priced.reduce((total, p) => total + p.prices[key], 0);
    const key = hasBudget && sum("recommended") > limit ? "basic" : "recommended";
    if (hasBudget && sum("basic") > limit) budgetTooLow = true;
    const outParts = priced.map(({ item, prices }) => ({
      service: item.service || toSalesService(item.row.service),
      rowId: item.row.id,
      scenario: item.row.scenario,
      price: prices[key],
      unit: item.row.unit || "one_time",
      time: item.row.time || "",
    }));
    const total = outParts.reduce((acc, part) => acc + part.price, 0);
    const totalByUnit = outParts.reduce((acc, part) => ({ ...acc, [part.unit]: (acc[part.unit] || 0) + part.price }), {});
    return {
      ...baseOptions(row, { low, high, basic, recommended, gstRate }),
      budgetTooLow,
      smaller: null,
      parts: outParts,
      total,
      totalByUnit,
      comboOption: key,
    };
  }

  if (hasBudget) {
    if (limit < low) {
      budgetTooLow = true;
      smaller = nearestSmaller(table, row, limit);
    } else if (limit < recommended) {
      recommended = niceAtMost(limit, low);
      if (basic >= recommended) {
        basic = niceAtMost(low + 0.15 * (recommended - low), low);
        if (basic >= recommended) basic = low;
        if (basic > recommended) basic = recommended;
      }
    }
  }

  return {
    ...baseOptions(row, { low, high, basic, recommended, gstRate }),
    budgetTooLow,
    smaller,
    parts: null,
    total: null,
  };
};

const baseOptions = (row, { low, high, basic, recommended, gstRate }) => ({
  rowId: row.id,
  service: row.service,
  salesService: toSalesService(row.service),
  scenario: row.scenario,
  unit: row.unit || "one_time",
  time: row.time || "",
  range: { low, high, openEnded: Boolean(row.openEnded) },
  recommendedBudget: { low: basic, high: recommended },
  basic: { price: basic },
  recommended: { price: recommended },
  gstRate,
});

/** Every ₹ amount derivable from the table (row low/high + computed Basic/Recommended), sorted. */
export const tablePrices = (table) => {
  const out = new Set();
  for (const row of tableRows(table)) {
    if (!row) continue;
    const { basic, recommended } = rowPrices(row);
    [toAmount(row.low), toAmount(row.high), basic, recommended].forEach((n) => out.add(n));
  }
  return [...out].sort((a, b) => a - b);
};

// ------------------------------------------------------------------ GST and payment parts
export const gstOf = (amount, rate = GST_RATE) => Math.round(toAmount(amount) * rate);

/** 20% / 40% / 40% + GST per part, the same numbers as project-payment-plan.js. */
export const installments = (price, rate = GST_RATE) => {
  const total = toAmount(price);
  const first = Math.round(total * INSTALLMENTS[0]);
  const second = Math.round(total * INSTALLMENTS[1]);
  const final = Math.max(0, total - first - second);
  return [first, second, final].map((base, index) => {
    const gst = gstOf(base, rate);
    return { part: index + 1, pct: Math.round(INSTALLMENTS[index] * 100), base, gst, total: base + gst };
  });
};

// ------------------------------------------------------------------ pickRow
const DEFAULT_ROW = Object.freeze({
  website: "web_business",
  store: "store_basic",
  app: "app_one",
  seo: "seo_local",
  social: "social_monthly",
  ads: "ads_mgmt",
  branding: "brand_logo",
  automation: "auto_chatbot",
  fix: "fix_small",
});

// Scenario words to find a rule's row when the admin renamed its id.
const SCENARIO_HINT = Object.freeze({
  web_landing: /landing|1 page|one page/i,
  web_business: /business website|5 to 8/i,
  web_redesign: /redesign/i,
  web_premium: /premium|3d/i,
  web_portal: /portal|web app|login/i,
  store_basic: /shopify|woocommerce|up to 50|online store/i, // round 8 (B3): "online store" too
  store_custom: /custom|food ordering/i,
  app_one: /one platform|android or iphone/i,
  app_both: /android \+ iphone|both/i,
  seo_local: /local/i,
  seo_full: /full seo|technical/i,
  brand_logo: /^logo$|logo\b(?!.*kit)/i,
  brand_kit: /brand kit|full brand/i,
  fix_small: /small fix|update/i,
  fix_maintenance: /maintenance/i,
});

const STORE_STRONG = /\b(shopify|woo ?commerce|e-?commerce|online (store|shop|dukaan)|sell (my |our )?products( online)?|food ordering|ordering (system|website|site|app))\b/;
const STORE_WEAK = /\b(store|shop online)\b/;
// round 9: "sell sarees online" is an online store too (lib/service-aliases.js SELLS_ONLINE_RE).
const storeStrong = (text) => STORE_STRONG.test(text) || SELLS_ONLINE_RE.test(text);

const SERVICE_HINTS = [
  ["automation", /\b(chat ?bot|whatsapp bot|ai bot|auto ?reply)\b/],
  ["app", /\b(app|apps|android|iphone|ios|mobile application|play ?store|app ?store)\b|ऐप/],
  ["branding", /\b(logo|brand ?kit|branding|visiting card|business card)\b|लोगो/],
  ["seo", /\b(seo|rank(ing)? on google|google (par|pe|me) (upar|top)|first page of google)\b/],
  ["ads", /\b(ads|advertis\w*|meta ads|google ads|facebook ads|instagram ads|campaigns?)\b|विज्ञापन/],
  ["social", /\b(social media|instagram|reels|posts|facebook page|youtube)\b|सोशल/],
  ["fix", /\b(fix|bug|broken|not working|error|slow site|website (theek|sudhar))\b/],
  ["website", /\b(website|web ?site|site|landing page|web page|webpage)\b|वेबसाइट/],
];

// round 8 (B3, senior's 2 Jan list 3.3): a custom store needs custom features. How many products the
// client sells never moves a store to "Custom store or food ordering" (a saree store with 200 products is
// an online store, ₹15,000 to ₹40,000): food ordering, a custom checkout or cart, several vendors or
// sellers, a marketplace, or a store built like Zomato / Amazon do.
export const CUSTOM_STORE_RE =
  /\b(custom (store|shop|website|platform|e-?commerce|checkout|cart)|food ordering|ordering (system|app|website|site)|order(ing)? system|multi[- ]?vendors?|multiple (vendors|sellers)|many (vendors|sellers)|sellers? (can )?(sign ?up|register|join)|vendors? (can )?(sign ?up|register|join)|marketplace|like (zomato|swiggy|amazon|flipkart|meesho))\b/;

const STYLE_TOPICS = new Set(["look", "feel", "tone", "colours"]);

const collectText = ({ brief, text }) => {
  const parts = [text];
  if (brief && typeof brief === "object") {
    parts.push(brief.serviceText, brief.businessText);
    if (Array.isArray(brief.notes)) parts.push(...brief.notes);
    if (brief.topics && typeof brief.topics === "object") {
      for (const [name, topic] of Object.entries(brief.topics)) {
        // A "Premium" look or a "Bold" feel is taste, not scope: it must not move the price row.
        if (STYLE_TOPICS.has(name)) continue;
        parts.push(topic && typeof topic === "object" ? topic.a : topic);
      }
    }
    if (Array.isArray(brief.recommendation?.items) && brief.recommendation.accepted !== false) parts.push(...brief.recommendation.items);
  }
  return parts
    .filter((part) => typeof part === "string" && part.trim())
    .join(" \n ")
    .toLowerCase();
};

const RULES = Object.freeze({
  website: [
    ["web_portal", (h) => /\b(portal|web ?app|dashboard|log ?ins?|sign ?up|member(ship)? area|user accounts?|customer accounts?|admin panel|student login)\b/.test(h)],
    ["web_premium", (h) => /\b(premium|3d|3-d|luxury|high[- ]end|animated|animations?|award[- ]winning)\b/.test(h)],
    [
      "web_redesign",
      (h, brief) =>
        /\b(re-?design|revamp|re-?do|makeover|new look|existing (site|website)|current (site|website)|old (site|website)|improve (my|our|the) (site|website)|update (my|our|the) (site|website)|already have a (site|website)|purani website|website (badalni|sudharni))\b/.test(h) ||
        /रीडिज़ाइन|पुरानी वेबसाइट/.test(h) ||
        (Boolean(brief?.websiteUrl) && !/\b(landing|one[- ]page|1[- ]page|single[- ]page)\b/.test(h)),
    ],
    ["web_landing", (h) => /\b(landing( page)?|one[- ]page(r)?|1[- ]page|single[- ]page|ek page)\b/.test(h) || /लैंडिंग|एक पेज/.test(h)],
  ],
  store: [
    // round 8 (B3): custom features only; a big catalogue stays on the online store row.
    ["store_custom", (h) => CUSTOM_STORE_RE.test(h)],
    ["store_basic", (h) => /\b(shopify|woo ?commerce|woo)\b/.test(h)],
  ],
  app: [
    [
      "app_both",
      (h, brief) => {
        const platforms = String(brief?.topics?.platforms?.a || "").toLowerCase();
        if (/\b(both|dono|all)\b|दोनों|android.*(ios|iphone)|(ios|iphone).*android/.test(platforms)) return true;
        return (
          /\b(android (and|&|\+) (ios|iphone|apple)|(ios|iphone|apple) (and|&|\+) android|both (platforms|android|ios|iphone)|cross[- ]platform|android aur (ios|iphone)|(ios|iphone) aur android|dono platform)\b/.test(h) ||
          /दोनों/.test(h)
        );
      },
    ],
  ],
  seo: [
    ["seo_full", (h) => /\b(full seo|complete seo|on[- ]page|off[- ]page|technical seo|backlinks?|all india|pan india|nationwide|national|international|global|e-?commerce seo|blogs?|blogging)\b/.test(h)],
    ["seo_local", (h) => /\b(local|google business|business profile|gmb|google maps?|near me|my (city|area))\b/.test(h)],
  ],
  branding: [
    ["brand_kit", (h) => /\b(brand ?kit|full brand(ing)?|complete brand(ing)?|brand identity|visiting cards?|business cards?|social (media )?kit|stationery|letter ?head|brand guide(lines)?)\b/.test(h)],
  ],
  fix: [
    ["fix_maintenance", (h) => /\b(maintenance|maintain|monthly|every month|ongoing|regular(ly)? updates?|manage (my|our|the) (site|website)|retainer|har mahine)\b/.test(h)],
  ],
});

// The service named first wins ("a website and SEO" → website, "SEO for my website" → seo); a store
// word always means an online store (spec fix 5), and a fix/bug word beats a plain "website".
const FIX_HINT = SERVICE_HINTS.find(([service]) => service === "fix")[1];
const inferService = (haystack) => {
  const cleaned = haystack.replace(/\b(play|app|google play) ?store\b/g, " ");
  if (storeStrong(cleaned) || STORE_WEAK.test(cleaned)) return "store";
  let best = null;
  for (const [service, pattern] of SERVICE_HINTS) {
    const match = pattern.exec(cleaned);
    if (match && (!best || match.index < best.index)) best = { service, index: match.index };
  }
  if (best?.service === "website" && FIX_HINT.test(cleaned)) return "fix";
  return best ? best.service : null;
};

const resolveRow = (table, priceService, id) => {
  const rows = rowsFor(table, priceService);
  if (!rows.length) return null;
  const byId = rows.find((row) => row.id === id);
  if (byId) return byId;
  const hint = SCENARIO_HINT[id];
  return (hint && rows.find((row) => hint.test(String(row.scenario || "")))) || null;
};

/**
 * Picks the price row for the lead's primary service from the service + what they described.
 * Rules: redesign/existing site, premium/3D, login/dashboard/portal, landing/1 page; online store
 * (Shopify/Woo, any number of products) vs custom features/food ordering (round 8: the product count
 * never decides); Android + iPhone/both; local vs full SEO; logo vs brand kit;
 * small fix vs maintenance. Default = the most common row of the service.
 *
 * Shopify / WooCommerce / e-commerce / "sell products" / food ordering always mean an online store
 * when the service is not set, "other" or "website" (spec fix 5). A food ordering APP stays an app
 * when the lead chose App (platform decides one/both); otherwise food ordering is store_custom
 * ("Custom store or food ordering system" in the price table).
 */
export const pickRow = (table, { service = null, brief = null, text = "" } = {}) => {
  const haystack = collectText({ brief, text });
  const cleaned = haystack.replace(/\b(play|app|google play) ?store\b/g, " ");
  let salesKey = String(service || brief?.services?.[0] || "").trim().toLowerCase() || null;
  if (!salesKey || salesKey === "other") salesKey = inferService(haystack) || salesKey;
  else if (salesKey === "website" && storeStrong(cleaned)) salesKey = "store";
  const priceService = toPriceService(salesKey);
  if (!priceService) return null;
  const rows = rowsFor(table, priceService);
  if (!rows.length) return null;

  for (const [id, test] of RULES[priceService] || []) {
    if (!test(cleaned, brief)) continue;
    const row = resolveRow(table, priceService, id);
    if (row) return row;
  }
  return resolveRow(table, priceService, DEFAULT_ROW[priceService]) || rows[0];
};

// round 8 (B3, the lead's note on B2's agreed smaller scope): a feature the client named that only a bigger
// website or store row covers ("online store", "cart", "200 products" on a 1 page site; "3D" on a business site).
const STORE_FEATURE_RE = /\b(cart|checkout|order tracking|track(ing)? orders?|\d[\d,]*\s*\+?\s*(products?|items?|skus?))\b/;
const ONE_PAGE_ROW_RE = /landing|1 page|one page/i;

/** The website or store row a feature's own words ask for by the rules (never the default row); null for any other feature. */
export const ruleRowOf = (table, text = "") => {
  const h = String(text || "").toLowerCase().replace(/\b(play|app|google play) ?store\b/g, " ");
  if (!h.trim()) return null;
  if (storeStrong(h) || STORE_WEAK.test(h) || STORE_FEATURE_RE.test(h)) {
    for (const [id, test] of RULES.store) if (test(h)) return resolveRow(table, "store", id);
    return resolveRow(table, "store", DEFAULT_ROW.store);
  }
  for (const [id, test] of RULES.website) if (test(h, null)) return resolveRow(table, "website", id);
  return null;
};

/**
 * Whether `row` does not cover a feature: the feature asks for a costlier website or store row, or more
 * than one page on a 1 page row ("6 pages" on "Landing page or 1 page site").
 */
export const beyondRow = (table, row, feature) => {
  if (!row || !feature) return false;
  const asked = ruleRowOf(table, feature);
  if (asked && asked.id !== row.id && Number(asked.low) > Number(row.low)) return true;
  const pages = /\b(\d+)\s*pages?\b/i.exec(String(feature));
  return Boolean(pages && Number(pages[1]) > 1 && ONE_PAGE_ROW_RE.test(String(row.scenario || "")));
};

// ------------------------------------------------------------------ formatting (Indian style)
const groupIndian = (n) => {
  const s = String(Math.abs(Math.trunc(n)));
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
};
const trimDecimals = (value) => String(Number(value.toFixed(2)));
const WORDS = {
  en: { lakh: "lakh", crore: "crore", month: "a month", to: "to" },
  hinglish: { lakh: "lakh", crore: "crore", month: "har mahine", to: "se" }, // round 6 (R5): "har mahine", not "per month"
  hi: { lakh: "लाख", crore: "करोड़", month: "प्रति माह", to: "से" },
};
const words = (lang) => WORDS[lang] || WORDS.en;

/** ₹12,000 · ₹1,23,456 · ₹1 lakh · ₹1.5 lakh · ₹2 crore (lakh/crore only for round amounts). */
export const formatRupees = (n, lang = "en") => {
  const value = Math.round(Number(n) || 0);
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const w = words(lang);
  if (abs >= 10_000_000 && abs % 100_000 === 0) return `${sign}₹${trimDecimals(abs / 10_000_000)} ${w.crore}`;
  if (abs >= 100_000 && abs % 5_000 === 0) return `${sign}₹${trimDecimals(abs / 100_000)} ${w.lakh}`;
  return `${sign}₹${groupIndian(abs)}`;
};

/** "₹10,000 a month" for monthly rows, "₹10,000" otherwise. */
export const formatPrice = (n, unit = "one_time", lang = "en") =>
  unit === "month" ? `${formatRupees(n, lang)} ${words(lang).month}` : formatRupees(n, lang);

/** Top of a range: "₹1 lakh+" when open ended. */
export const formatRangeHigh = (range, lang = "en") => `${formatRupees(range?.high ?? 0, lang)}${range?.openEnded ? "+" : ""}`;

/** "₹5,000 to ₹1 lakh+" (hi: "₹5,000 से ₹1 लाख+"); adds "a month" for monthly ranges. */
export const formatRange = (range, lang = "en") => {
  if (!range) return "";
  const text = `${formatRupees(range.low, lang)} ${words(lang).to} ${formatRangeHigh(range, lang)}`;
  return range.unit === "month" ? `${text} ${words(lang).month}` : text;
};
