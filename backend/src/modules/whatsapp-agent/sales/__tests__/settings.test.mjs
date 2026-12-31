// Part A: settings.js with a fake Prisma (no database). Run from backend/:
//   node --test src/modules/whatsapp-agent/sales/__tests__/settings.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  SettingsValidationError,
  createMemorySettingsStore,
  createSettingsStore,
  validateSetting,
} from "../settings.js";
import { DEFAULT_PRICE_ROWS, EXPERT_SIGNUP_PATH, SETTING_KEYS } from "../constants.js";

const silent = { warn() {}, info() {}, error() {} };

const createFakePrisma = (initial = {}) => {
  const rows = new Map(Object.entries(initial).map(([key, value]) => [key, { key, value, updatedById: null }]));
  const calls = { findUnique: 0, findMany: 0, upsert: [], deleteMany: [] };
  return {
    rows,
    calls,
    whatsAppBotSetting: {
      async findUnique({ where }) {
        calls.findUnique += 1;
        return rows.get(where.key) || null;
      },
      async findMany({ where } = {}) {
        calls.findMany += 1;
        const keys = where?.key?.in;
        return [...rows.values()].filter((row) => !keys || keys.includes(row.key));
      },
      async upsert({ where, create, update }) {
        calls.upsert.push({ where, create, update });
        const existing = rows.get(where.key);
        const next = existing ? { ...existing, ...update } : { ...create };
        rows.set(where.key, next);
        return next;
      },
      async deleteMany({ where }) {
        calls.deleteMany.push(where);
        const had = rows.delete(where.key);
        return { count: had ? 1 : 0 };
      },
    },
  };
};

test("defaults: shapes from CONTRACTS.md built from constants.js", () => {
  assert.deepEqual(Object.keys(DEFAULT_SETTINGS).sort(), Object.values(SETTING_KEYS).sort());
  assert.equal(DEFAULT_SETTINGS.price_table.gstRate, 0.18);
  assert.equal(DEFAULT_SETTINGS.price_table.rows.length, DEFAULT_PRICE_ROWS.length);
  const emptyRoute = { whatsapp: [], emails: [] };
  assert.deepEqual(DEFAULT_SETTINGS.talk_to_expert, {
    number: "918447788703", alertWhatsapp: ["918447788703"], alertEmails: [], highValueThreshold: 30000,
    routes: { talk: emptyRoute, high_value: emptyRoute, payment_failed: emptyRoute, new_lead: emptyRoute },
  });
  // round 4 (B1): reviews/samples only when asked; nothing after the pay link.
  assert.deepEqual(DEFAULT_SETTINGS.links, { reviewsUrl: "", expertSignupPath: EXPERT_SIGNUP_PATH, samples: {}, onlyWhenAsked: true, afterPayQuestion: false });
  const noTemplate = { name: "", language: "" };
  // round 4 (B2): one sequence of 3 follow-ups per lead (6 / 42 / 84 h), a template pick per follow-up number;
  // the older per-stage fields stay for follow-ups planned before the change.
  assert.deepEqual(DEFAULT_SETTINGS.followups, {
    enabled: true, sequence: [{ afterHours: 6 }, { afterHours: 42 }, { afterHours: 84 }],
    firstAfterHours: [3, 6], secondAfterDays: [3, 4], maxPerStage: 2, templateName: "",
    templates: {
      followup_1: noTemplate, followup_2: noTemplate, followup_3: noTemplate, expert_accepted: noTemplate,
      payment_reminder: noTemplate, quiet_price: noTemplate, quiet_proposal: noTemplate,
    },
    paymentReminderHours: 24,
  });
  assert.equal(validateSetting("followups", { sequence: [{ afterHours: 6 }, { afterHours: 6 }, { afterHours: 84 }] }).ok, false, "each later than the one before");
  assert.equal(validateSetting("followups", { sequence: [{ afterHours: 6 }, { afterHours: 42 }, { afterHours: 400 }] }).ok, false, "at most 14 days");
  assert.equal(validateSetting("followups", { sequence: [{ afterHours: 2 }, { afterHours: 24 }, { afterHours: 72 }] }).ok, true);
  // round 4 (C2, senior's doc 3.1): round 2 experts, the internal team step and the PM step.
  assert.deepEqual(DEFAULT_SETTINGS.refunds, {
    autoRefundNoAccept: false,
    noAcceptUpdateHours: 24,
    noAcceptRefundHours: 48,
    round2Experts: 4,
    expireUnansweredAtRound2: true,
    internalAfterHours: 36,
    pmAfterHours: 42,
  });
  assert.equal(validateSetting("refunds", { round2Experts: 6 }).ok, false, "at most 5 open invites");
  assert.equal(validateSetting("refunds", { internalAfterHours: 0, pmAfterHours: 0, round2Experts: 0 }).ok, true, "0 = off");
  assert.deepEqual(DEFAULT_SETTINGS.company, { legalName: "", gstin: "", address: "", invoiceFromEmail: "" });
  assert.equal(DEFAULT_SETTINGS.add_ons.offers.website.service, "seo");
  assert.equal(DEFAULT_SETTINGS.add_ons.offers.social.fromPrice, 2000);
  assert.deepEqual(DEFAULT_SETTINGS.inspiration, { enabled: true, searchModel: "", fallback: {}, blockedDomains: [] });
  assert.deepEqual(DEFAULT_SETTINGS.flow, {
    marketplacePublic: false, minQuestions: 2, maxQuestions: 5, autoHireFirstAcceptance: true, aiJudge: true, judgeModel: "", plannerModel: "",
  });
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS.price_table.rows[0]));
  for (const key of Object.keys(DEFAULT_SETTINGS)) assert.equal(validateSetting(key, {}).ok, true, key);
});

test("validation: unknown keys and bad values are rejected with readable errors", () => {
  const unknown = validateSetting("nope", {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors[0].message, /Unknown setting key/);

  const row = (patch) => ({ id: "r1", service: "website", scenario: "Test", low: 1000, high: 2000, unit: "one_time", time: "1 week", ...patch });
  const bad = (value) => validateSetting("price_table", { rows: [value] });
  assert.equal(bad(row({ low: 1000.5 })).ok, false); // integers only
  assert.equal(bad(row({ low: -1 })).ok, false);
  assert.equal(bad(row({ low: "1000" })).ok, false);
  const lowHigh = bad(row({ low: 3000, high: 2000 }));
  assert.equal(lowHigh.ok, false);
  assert.deepEqual(lowHigh.errors[0], { path: "rows.0.high", message: "High must be ≥ low" });
  assert.equal(bad(row({ unit: "week" })).ok, false);
  // Any price group may be used (a service made in Admin → Services gets its own), but only as a code.
  assert.equal(bad(row({ service: "Cooking classes" })).ok, false);
  assert.equal(bad(row({ service: "" })).ok, false);
  assert.equal(bad(row({ service: "cooking" })).ok, true);
  assert.equal(bad(row({ basic: 1500, recommended: 1400 })).ok, false);
  assert.equal(bad(row({ basic: 500 })).ok, false); // outside the row
  assert.equal(bad(row({ scenario: "  " })).ok, false);
  assert.equal(validateSetting("price_table", { rows: [] }).ok, false);
  assert.equal(validateSetting("price_table", { rows: [row(), row()] }).ok, false); // duplicate id
  assert.equal(validateSetting("price_table", { gstRate: 0.2 }).ok, false); // GST fixed at 18%
  const good = validateSetting("price_table", { rows: [row({ openEnded: true, basic: 1200, recommended: 1800 })] });
  assert.equal(good.ok, true, JSON.stringify(good.errors));
  assert.equal(good.value.rows[0].basic, 1200);
  const noOverride = validateSetting("price_table", { rows: [row({ basic: null })] });
  assert.equal(noOverride.ok, true);
  assert.equal("basic" in noOverride.value.rows[0], false);

  // Phones: digits, 10 to 15 long (spaces, + and dashes are stripped).
  assert.equal(validateSetting("talk_to_expert", { number: "12345" }).ok, false);
  assert.equal(validateSetting("talk_to_expert", { number: "91844778870399999" }).ok, false);
  assert.equal(validateSetting("talk_to_expert", { number: "91abc4778870" }).ok, false);
  assert.equal(validateSetting("talk_to_expert", { alertWhatsapp: ["918447788703", "123"] }).ok, false);
  assert.equal(validateSetting("talk_to_expert", { number: "+91 84477-88703" }).value.number, "918447788703");
  // Emails.
  assert.equal(validateSetting("talk_to_expert", { alertEmails: ["not-an-email"] }).ok, false);
  assert.deepEqual(validateSetting("talk_to_expert", { alertEmails: ["Team@Catalance.in"] }).value.alertEmails, ["team@catalance.in"]);
  assert.equal(validateSetting("talk_to_expert", { highValueThreshold: -5 }).ok, false);
  assert.equal(validateSetting("company", { invoiceFromEmail: "x@" }).ok, false);
  assert.equal(validateSetting("company", { gstin: "123" }).ok, false);
  assert.equal(validateSetting("company", { gstin: "07abcde1234f1z5" }).value.gstin, "07ABCDE1234F1Z5");
  // URLs: https or empty.
  assert.equal(validateSetting("links", { reviewsUrl: "http://reviews.example.com" }).ok, false);
  assert.equal(validateSetting("links", { reviewsUrl: "javascript:alert(1)" }).ok, false);
  assert.equal(validateSetting("links", { reviewsUrl: "https://g.page/r/catalance/review" }).ok, true);
  assert.equal(validateSetting("links", { reviewsUrl: "" }).ok, true);
  assert.equal(validateSetting("links", { expertSignupPath: "//evil.com" }).ok, false);
  assert.equal(validateSetting("links", { expertSignupPath: "/signup" }).ok, true);
  // Others.
  assert.equal(validateSetting("flow", { minQuestions: 6, maxQuestions: 3 }).ok, false);
  assert.equal(validateSetting("flow", { marketplacePublic: "yes" }).ok, false);
  assert.equal(validateSetting("followups", { maxPerStage: 3 }).ok, false);
  assert.equal(validateSetting("followups", { templateName: "Bad Name" }).ok, false);
  assert.equal(validateSetting("followups", { firstAfterHours: [6, 3] }).ok, false);
  assert.equal(validateSetting("refunds", { noAcceptUpdateHours: 50, noAcceptRefundHours: 48 }).ok, false);
  assert.equal(validateSetting("add_ons", { offers: { website: { service: "cooking", fromPrice: 100 } } }).ok, false);
  assert.equal(validateSetting("add_ons", { offers: { website: null } }).ok, true);
  assert.equal(validateSetting("inspiration", { fallback: { "website:restaurant": [{ url: "http://x.com", title: "x" }] } }).ok, false);
  assert.deepEqual(validateSetting("inspiration", { blockedDomains: ["https://Spam.com/page"] }).value.blockedDomains, ["spam.com"]);
  assert.equal(validateSetting("flow", "nope").ok, false);
});

test("validation: unknown fields inside a value are dropped", () => {
  const result = validateSetting("flow", { aiJudge: false, hacker: true });
  assert.equal(result.ok, true);
  assert.equal(result.value.aiJudge, false);
  assert.equal("hacker" in result.value, false);
});

test("get: stored value deep-merged over the default (never null)", async () => {
  const prisma = createFakePrisma({ talk_to_expert: { number: "919999999999" }, flow: { aiJudge: false } });
  const store = createSettingsStore({ prisma, logger: silent });
  const talk = await store.get("talk_to_expert");
  assert.equal(talk.number, "919999999999");
  assert.deepEqual(talk.alertWhatsapp, ["918447788703"]);
  assert.equal(talk.highValueThreshold, 30000);
  const flow = await store.get("flow");
  assert.equal(flow.aiJudge, false);
  assert.equal(flow.maxQuestions, 5);
  const links = await store.get("links");
  assert.deepEqual(links, DEFAULT_SETTINGS.links);
  await assert.rejects(store.get("nope"), SettingsValidationError);
  // Returned values are copies: callers cannot change the cache.
  talk.alertWhatsapp.push("910000000000");
  assert.deepEqual((await store.get("talk_to_expert")).alertWhatsapp, ["918447788703"]);
});

test("get: a corrupt stored field falls back to its default, one bad price row is skipped", async () => {
  const prisma = createFakePrisma({
    talk_to_expert: { number: "oops", highValueThreshold: 50000 },
    price_table: { rows: [{ id: "bad", service: "website", scenario: "x", low: 5, high: 1, unit: "one_time" }, { id: "ok", service: "website", scenario: "Fine", low: 1000, high: 2000, unit: "one_time" }] },
    flow: "not an object",
  });
  const store = createSettingsStore({ prisma, logger: silent });
  const talk = await store.get("talk_to_expert");
  assert.equal(talk.number, "918447788703");
  assert.equal(talk.highValueThreshold, 50000);
  const table = await store.get("price_table");
  assert.deepEqual(table.rows.map((r) => r.id), ["ok"]);
  assert.deepEqual(await store.get("flow"), DEFAULT_SETTINGS.flow);
});

test("cache: 30 s, cleared on set and reset", async () => {
  let clock = 1_000_000;
  const prisma = createFakePrisma();
  const store = createSettingsStore({ prisma, now: () => clock, logger: silent });
  await store.get("flow");
  await store.get("flow");
  assert.equal(prisma.calls.findUnique, 1);
  clock += 29_000;
  await store.get("flow");
  assert.equal(prisma.calls.findUnique, 1);
  clock += 2_000;
  await store.get("flow");
  assert.equal(prisma.calls.findUnique, 2);

  // Someone else writes the row: still cached until set/reset or 30 s.
  prisma.rows.set("flow", { key: "flow", value: { aiJudge: false } });
  assert.equal((await store.get("flow")).aiJudge, true);
  await store.set("links", { reviewsUrl: "https://reviews.example.com/catalance" }, { userId: "admin1" });
  assert.equal((await store.get("flow")).aiJudge, false);

  const all = await store.getAll();
  const findManyCalls = prisma.calls.findMany;
  await store.getAll();
  assert.equal(prisma.calls.findMany, findManyCalls); // every key cached
  assert.equal(all.links.reviewsUrl, "https://reviews.example.com/catalance");
  assert.deepEqual(Object.keys(all).sort(), Object.values(SETTING_KEYS).sort());
});

test("set: validates, merges over the current value, stores the full value with the admin id", async () => {
  const prisma = createFakePrisma({ talk_to_expert: { number: "919999999999" } });
  const store = createSettingsStore({ prisma, logger: silent });
  const saved = await store.set("talk_to_expert", { alertEmails: ["ops@example.com"] }, { userId: "admin1" });
  assert.equal(saved.number, "919999999999"); // kept from the current value
  assert.deepEqual(saved.alertEmails, ["ops@example.com"]);
  const call = prisma.calls.upsert.at(-1);
  assert.deepEqual(call.where, { key: "talk_to_expert" });
  assert.equal(call.create.updatedById, "admin1");
  assert.equal(call.update.updatedById, "admin1");
  assert.deepEqual(call.update.value, saved);

  await assert.rejects(
    store.set("talk_to_expert", { number: "12" }),
    (error) => error instanceof SettingsValidationError && error.statusCode === 400 && error.errors[0].path === "number",
  );
  await assert.rejects(store.set("nope", {}), SettingsValidationError);
  await assert.rejects(store.set("flow", "x"), SettingsValidationError);
  assert.equal(prisma.calls.upsert.length, 1); // nothing written for invalid values
});

test("set: a field sent replaces the current one (a removed fallback key goes away)", async () => {
  const link = { url: "https://example.com", title: "Example", line: "Clean menu" };
  const prisma = createFakePrisma({ inspiration: { fallback: { website: [link], logo: [link] } } });
  const store = createSettingsStore({ prisma, logger: silent });
  const saved = await store.set("inspiration", { fallback: { website: [link] } });
  assert.deepEqual(Object.keys(saved.fallback), ["website"]);
  assert.equal(saved.enabled, true);
});

test("reset: deletes the row and returns the default", async () => {
  const prisma = createFakePrisma({ flow: { aiJudge: false } });
  const store = createSettingsStore({ prisma, logger: silent });
  assert.equal((await store.get("flow")).aiJudge, false);
  const value = await store.reset("flow");
  assert.deepEqual(value, DEFAULT_SETTINGS.flow);
  assert.deepEqual(prisma.calls.deleteMany.at(-1), { key: "flow" });
  assert.equal((await store.get("flow")).aiJudge, true);
});

test("read errors: last good value, else the default (the bot keeps working)", async () => {
  const prisma = createFakePrisma({ flow: { aiJudge: false } });
  let clock = 0;
  const store = createSettingsStore({ prisma, now: () => clock, logger: silent });
  assert.equal((await store.get("flow")).aiJudge, false);
  prisma.whatsAppBotSetting.findUnique = async () => {
    throw new Error("db down");
  };
  prisma.whatsAppBotSetting.findMany = async () => {
    throw new Error("db down");
  };
  clock += 60_000;
  assert.equal((await store.get("flow")).aiJudge, false);
  assert.deepEqual(await store.get("links"), DEFAULT_SETTINGS.links);
  const all = await store.getAll();
  assert.equal(all.flow.aiJudge, false);
});

test("lazy prisma: getPrisma is only called on first use", async () => {
  let loads = 0;
  const prisma = createFakePrisma();
  const store = createSettingsStore({ getPrisma: async () => { loads += 1; return prisma; }, logger: silent });
  assert.equal(loads, 0);
  await store.get("flow");
  assert.equal(loads, 1);
});

test("memory store: same interface, overrides, validation on set", async () => {
  const store = createMemorySettingsStore({ flow: { aiJudge: false }, talk_to_expert: { highValueThreshold: 50000 } });
  assert.equal((await store.get("flow")).aiJudge, false);
  assert.equal((await store.get("flow")).minQuestions, 2);
  assert.equal((await store.get("talk_to_expert")).number, "918447788703");
  assert.equal((await store.getAll()).talk_to_expert.highValueThreshold, 50000);
  await store.set("flow", { marketplacePublic: true });
  assert.equal((await store.get("flow")).marketplacePublic, true);
  assert.equal((await store.get("flow")).aiJudge, false);
  await assert.rejects(store.set("flow", { minQuestions: 9, maxQuestions: 2 }), SettingsValidationError);
  assert.deepEqual(await store.reset("flow"), DEFAULT_SETTINGS.flow);
  assert.throws(() => createMemorySettingsStore({ nope: {} }), SettingsValidationError);
});
