// Expert matching rules (round 4, C1): how the WhatsApp expert cards (sales/experts.js top()) are ordered,
// how many are shown, and WHY each expert was shown. Admin → Expert rules → "Matching rules"
// (Save, History, Restore; key "expert_matching_rules" in whatsapp_bot_settings).
//
// Factors (each on/off, in an order, with a weight):
//   budget_fit   the expert's own price fits the offer for the client's amount (unknown price = half)
//   service      the expert offers the project's service
//   fit          the matcher's fit (skills, niche, past work) in 10-point bands
//   rating       real rating, then the number of reviews
//   availability the expert is open to work
// Modes: "order" = strict order (the first factor decides, the next breaks ties ...; the default order is
// exactly the old fixed rule: priced first, service, fit band, rating, reviews); "weights" = one score
// 0-100 from the weights. "Internal team first" puts internal team experts (experts/internal-team.js)
// before everyone. Experts above the price stay hidden unless "Hide experts above the price" is off.
//
//   normalizeMatchingRules(input)                       → { ok, value } | { ok: false, errors }
//   matchingRulesSetting                                → read/get/save/history/restore
//   rankExpertCards(cards, { rules, maxPrice, internalIds, limit }) → chosen cards with whyShown (+ score)

import { createVersionedSetting } from "../../experts/versioned-setting.js";

export const MATCHING_RULES_KEY = "expert_matching_rules";
export const MATCHING_FACTORS = Object.freeze([
  { key: "budget_fit", label: "Budget fit", hint: "The expert's own price fits the offer for the client's amount. Unknown price counts as half." },
  { key: "service", label: "Service match", hint: "The expert offers the project's service." },
  { key: "fit", label: "Skills and past work", hint: "The matcher's fit: skills, niche and past work, in 10-point bands." },
  { key: "rating", label: "Rating and reviews", hint: "Real rating, then the number of reviews. New experts count as 0." },
  { key: "availability", label: "Open to work", hint: "The expert is marked open to work." },
]);
const FACTOR_KEYS = MATCHING_FACTORS.map((factor) => factor.key);
export const MAX_SHOWN = 5;

export const DEFAULT_MATCHING_RULES = Object.freeze({
  mode: "order",
  factors: [
    { key: "budget_fit", on: true, weight: 30 },
    { key: "service", on: true, weight: 30 },
    { key: "fit", on: true, weight: 20 },
    { key: "rating", on: true, weight: 15 },
    { key: "availability", on: true, weight: 5 },
  ],
  internalTeamFirst: false,
  hideAbovePrice: true,
  showCount: 3,
});

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const normalizeMatchingRules = (input) => {
  const raw = isPlainObject(input) ? input : {};
  const errors = [];
  const mode = raw.mode === undefined ? DEFAULT_MATCHING_RULES.mode : String(raw.mode);
  if (!["order", "weights"].includes(mode)) errors.push({ path: "mode", message: 'Pick "order" or "weights"' });

  const seen = new Set();
  const factors = [];
  const list = Array.isArray(raw.factors) ? raw.factors : DEFAULT_MATCHING_RULES.factors;
  list.forEach((entry, index) => {
    const key = String(entry?.key || "");
    if (!FACTOR_KEYS.includes(key)) {
      errors.push({ path: `factors.${index}.key`, message: `Unknown factor "${key}"` });
      return;
    }
    if (seen.has(key)) return;
    seen.add(key);
    const weight = entry?.weight === undefined || entry?.weight === "" ? DEFAULT_MATCHING_RULES.factors.find((f) => f.key === key).weight : Number(entry.weight);
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) errors.push({ path: `factors.${index}.weight`, message: "Use a whole number from 0 to 100" });
    factors.push({ key, on: entry?.on !== false, weight: Number.isInteger(weight) ? Math.max(0, Math.min(100, weight)) : 0 });
  });
  for (const key of FACTOR_KEYS) if (!seen.has(key)) factors.push({ key, on: false, weight: 0 });

  const showCount = raw.showCount === undefined || raw.showCount === "" ? DEFAULT_MATCHING_RULES.showCount : Number(raw.showCount);
  if (!Number.isInteger(showCount) || showCount < 1 || showCount > MAX_SHOWN) errors.push({ path: "showCount", message: `Use a whole number from 1 to ${MAX_SHOWN}` });

  if (mode === "weights" && !factors.some((factor) => factor.on && factor.weight > 0)) {
    errors.push({ path: "factors", message: "With weights, give at least one switched-on factor a weight above 0" });
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      mode,
      factors,
      internalTeamFirst: raw.internalTeamFirst === true,
      hideAbovePrice: raw.hideAbovePrice === undefined ? true : raw.hideAbovePrice !== false,
      showCount,
    },
  };
};

export const matchingRulesSetting = createVersionedSetting({
  key: MATCHING_RULES_KEY,
  defaults: DEFAULT_MATCHING_RULES,
  normalize: normalizeMatchingRules,
});

const inr = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

/** 0..1 for one factor. Card fields: price, rating, reviewCount, _serviceMatch, _band, _openToWork. */
export const factorValue = (key, card, { maxPrice = null } = {}) => {
  switch (key) {
    case "service":
      return card._serviceMatch ? 1 : 0;
    case "budget_fit":
      if (maxPrice === null || maxPrice === undefined) return 1;
      if (card.price === null || card.price === undefined) return 0.5;
      return card.price <= maxPrice ? 1 : 0;
    case "fit":
      return Math.max(0, Math.min(10, Number(card._band) || 0)) / 10;
    case "rating":
      return Number(card.rating) > 0 ? Math.min(5, Number(card.rating)) / 5 : 0;
    case "availability":
      return card._openToWork === false ? 0 : 1;
    default:
      return 0;
  }
};

const reasonFor = (key, card, { maxPrice = null } = {}) => {
  switch (key) {
    case "service":
      return card._serviceMatch ? "Offers this service" : "Related service only";
    case "budget_fit":
      if (maxPrice === null || maxPrice === undefined) return "No amount yet, price not checked";
      if (card.price === null || card.price === undefined) return "No project price on the profile";
      return card.price <= maxPrice ? `Price ${inr(card.price)} fits (up to ${inr(maxPrice)})` : `Price ${inr(card.price)} is above ${inr(maxPrice)}`;
    case "fit":
      return `Skills and past work fit ${Math.round(Number(card._matchPercent) || 0)}%`;
    case "rating":
      return Number(card.rating) > 0 ? `Rated ${Number(card.rating).toFixed(1)} (${Number(card.reviewCount) || 0} reviews)` : "New, no reviews yet";
    case "availability":
      return card._openToWork === false ? "Not marked open to work" : "Open to work";
    default:
      return null;
  }
};

/**
 * Orders the cards with the rules and keeps the first `limit`. Each chosen card gets whyShown (plain
 * reasons, for admin only) and, in weights mode, score (0-100). Above-price experts are dropped when
 * hideAbovePrice is on (the old rule).
 */
export const rankExpertCards = (cards = [], { rules = DEFAULT_MATCHING_RULES, maxPrice = null, internalIds = [], limit = 3 } = {}) => {
  const checked = normalizeMatchingRules(rules);
  const r = checked.ok ? checked.value : normalizeMatchingRules(DEFAULT_MATCHING_RULES).value;
  const internal = new Set((internalIds || []).map(String));
  const active = r.factors.filter((factor) => factor.on);
  const ctx = { maxPrice: maxPrice === undefined ? null : maxPrice };

  const pool = (Array.isArray(cards) ? cards : []).filter((card) => {
    if (!r.hideAbovePrice || ctx.maxPrice === null) return true;
    return card.price === null || card.price === undefined || card.price <= ctx.maxPrice;
  });

  const totalWeight = active.reduce((sum, factor) => sum + factor.weight, 0);
  const scored = pool.map((card) => {
    const isInternal = internal.has(String(card.freelancerId));
    const values = Object.fromEntries(active.map((factor) => [factor.key, factorValue(factor.key, card, ctx)]));
    const score =
      r.mode === "weights" && totalWeight > 0
        ? Math.round((active.reduce((sum, factor) => sum + factor.weight * values[factor.key], 0) / totalWeight) * 1000) / 10
        : null;
    return { card, isInternal, values, score };
  });

  const compare = (a, b) => {
    if (r.internalTeamFirst && a.isInternal !== b.isInternal) return a.isInternal ? -1 : 1;
    if (r.mode === "weights") {
      if (b.score !== a.score) return (b.score ?? 0) - (a.score ?? 0);
    } else {
      for (const factor of active) {
        const diff = b.values[factor.key] - a.values[factor.key];
        if (diff) return diff;
        if (factor.key === "rating") {
          const reviews = (Number(b.card.reviewCount) || 0) - (Number(a.card.reviewCount) || 0);
          if (reviews) return reviews;
        }
      }
    }
    return (Number(a.card._rank) || 0) - (Number(b.card._rank) || 0);
  };

  const max = Math.max(1, Math.min(10, Number(limit) || r.showCount));
  return scored
    .sort(compare)
    .slice(0, max)
    .map((entry, index) => {
      const whyShown = [
        ...(r.internalTeamFirst && entry.isInternal ? ["Internal team"] : []),
        ...active.map((factor) => reasonFor(factor.key, entry.card, ctx)).filter(Boolean),
        ...(Array.isArray(entry.card._matchReasons) ? entry.card._matchReasons.slice(0, 2).map((reason) => `Matcher: ${reason}`) : []),
      ];
      return { ...entry.card, whyShown, position: index + 1, ...(entry.score !== null ? { score: entry.score } : {}), ...(entry.isInternal ? { internalTeam: true } : {}) };
    });
};
