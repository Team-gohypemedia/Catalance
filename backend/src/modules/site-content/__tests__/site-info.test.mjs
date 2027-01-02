// Round 8 (W1): contact and business details, page switches and legal pages (site-info.js,
// legal-defaults.js, site-setting-store.js, the new routes). Fakes only, no database. No real phone
// numbers, emails or GSTIN in here: the defaults are compared with the module's own constants.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  DEFAULT_BUSINESS,
  DEFAULT_LEGAL_PAGES,
  DEFAULT_SWITCHES,
  LEGAL_PAGE_SLUGS,
  cleanPhoneNumber,
  isValidDateText,
  normalizeBusiness,
  normalizeLegalPage,
  normalizeSwitches,
  toPublicLegalPage,
  toPublicSiteInfo,
  validateBusiness,
  validateLegalPage,
  validateSwitches,
} from "../site-info.js";
import { SITE_SETTINGS, SiteSettingError, createSiteSettingStore, isSiteSettingName } from "../site-setting-store.js";
import { createAdminSiteContentRouter, createPublicSiteContentRouter } from "../../../routes/site-content.routes.js";

const quiet = { warn() {} };
const FAKE_MOBILE = `98765${"43210"}`; // a placeholder, not a real number

const fakePrisma = () => {
  const rows = new Map();
  return {
    rows,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => rows.get(where.key) || null,
      upsert: async ({ where, create, update }) => {
        const existing = rows.get(where.key);
        const row = existing ? { ...existing, ...update, updatedAt: new Date() } : { ...create, updatedAt: new Date() };
        rows.set(where.key, row);
        return row;
      },
    },
    user: { findMany: async () => [{ id: "admin-1", fullName: "Admin One" }] },
  };
};

const fakeVersions = () => {
  const list = [];
  return {
    list: async (scope) => list.filter((row) => row.scope === scope),
    get: async (id) => list.find((row) => row.id === id) || null,
    save: async ({ scope, value, note, userId }) => {
      const row = { id: `v${list.length + 1}`, scope, value: JSON.parse(JSON.stringify(value)), note, createdById: userId || null, createdAt: new Date("2027-01-02T10:00:00Z") };
      list.unshift(row);
      return row.id;
    },
    rows: list,
  };
};

const storeFor = (name, prisma = fakePrisma(), versions = fakeVersions()) => {
  const setting = SITE_SETTINGS[name];
  return createSiteSettingStore({ key: setting.key, label: setting.label, validate: setting.validate, normalize: setting.normalize, prisma, versions, logger: quiet });
};

// ---------------------------------------------------------------- business details

test("business: defaults are complete and valid (they pass their own validation)", () => {
  const value = normalizeBusiness(null);
  assert.deepEqual(value, { ...DEFAULT_BUSINESS });
  const { errors } = validateBusiness({ ...DEFAULT_BUSINESS });
  assert.deepEqual(errors, []);
  assert.equal(DEFAULT_BUSINESS.callNumber, "", "calls use the WhatsApp number until the team adds another");
  assert.match(DEFAULT_BUSINESS.whatsappNumber, /^91\d{10}$/);
});

test("business: cleans phone numbers, email and GSTIN; refuses bad ones with the field name", () => {
  const { value, errors } = validateBusiness({
    businessName: "  Example   Media ",
    gstin: "07abcde1234f1z5",
    address: " Shop 1,\n Example Road ",
    email: " Team@Example.COM ",
    whatsappNumber: `+91 ${FAKE_MOBILE.slice(0, 5)} ${FAKE_MOBILE.slice(5)}`,
    callNumber: `0${FAKE_MOBILE}`,
    hours: " Monday to Friday ",
  });
  assert.deepEqual(errors, []);
  assert.equal(value.businessName, "Example Media");
  assert.equal(value.gstin, "07ABCDE1234F1Z5");
  assert.equal(value.address, "Shop 1, Example Road");
  assert.equal(value.email, "team@example.com");
  assert.equal(value.whatsappNumber, `91${FAKE_MOBILE}`);
  assert.equal(value.callNumber, `91${FAKE_MOBILE}`);

  const bad = validateBusiness({ businessName: "", gstin: "123", email: "nope", whatsappNumber: "12", callNumber: "abc12", hours: "" });
  assert.deepEqual(bad.errors.map((error) => error.field).sort(), ["callNumber", "email", "gstin", "hours", "whatsappNumber"]);
  // round 8 (lead): the business name is optional (empty = no business block, as before round 8).
  assert.equal(bad.value.businessName, "");
  assert.deepEqual(validateBusiness({ gstin: "", callNumber: "" }).errors, [], "GSTIN and the call number may be empty");
  assert.equal(validateBusiness("x").errors[0].field, "value");
});

test("business: normalize keeps good fields and puts back the default for bad ones", () => {
  const value = normalizeBusiness({ businessName: "Example LLP", email: "bad", whatsappNumber: FAKE_MOBILE, extra: "dropped" });
  assert.equal(value.businessName, "Example LLP");
  assert.equal(value.email, DEFAULT_BUSINESS.email);
  assert.equal(value.whatsappNumber, `91${FAKE_MOBILE}`);
  assert.equal("extra" in value, false);
});

test("cleanPhoneNumber and isValidDateText", () => {
  assert.equal(cleanPhoneNumber(`0091${FAKE_MOBILE}`), `91${FAKE_MOBILE}`);
  assert.equal(cleanPhoneNumber(`+44 20 7946 0000`), "442079460000");
  assert.equal(cleanPhoneNumber("12345"), "");
  assert.equal(cleanPhoneNumber(""), "");
  assert.equal(isValidDateText("2027-01-02"), true);
  assert.equal(isValidDateText("2027-02-30"), false);
  assert.equal(isValidDateText("02/01/2027"), false);
});

// ---------------------------------------------------------------- switches

// round 8 (lead): Marketplace stays on by default, as before round 8 (the user's choice).
test("switches: Marketplace and Campus on by default; only true/false saved", () => {
  assert.deepEqual(normalizeSwitches(null), { marketplacePublic: true, campusPublic: true });
  assert.deepEqual(DEFAULT_SWITCHES, { marketplacePublic: true, campusPublic: true });
  assert.deepEqual(validateSwitches({ marketplacePublic: false }).value, { marketplacePublic: false, campusPublic: true });
  assert.equal(validateSwitches({ campusPublic: "off" }).errors[0].field, "campusPublic");
  assert.deepEqual(normalizeSwitches({ marketplacePublic: "yes", campusPublic: false }), { marketplacePublic: true, campusPublic: false });
});

// ---------------------------------------------------------------- legal pages

test("legal defaults: five pages, each valid, dated and with sections", () => {
  assert.deepEqual([...LEGAL_PAGE_SLUGS], ["terms", "privacy", "refund", "fees", "security"]);
  for (const slug of LEGAL_PAGE_SLUGS) {
    const page = DEFAULT_LEGAL_PAGES[slug];
    assert.ok(page.title, slug);
    assert.equal(isValidDateText(page.lastUpdated), true, slug);
    assert.ok(page.sections.length >= 3, slug);
    assert.deepEqual(validateLegalPage(page, slug).errors, [], slug);
    assert.deepEqual(normalizeLegalPage(null, slug), { title: page.title, lastUpdated: page.lastUpdated, sections: page.sections.map((s) => ({ ...s })) });
  }
});

// round 8 (lead): the defaults are the old pages' text (the user asked that code does not change the website
// text); the team rewrites them in admin.
test("legal defaults are the text of the old pages, as plain text", () => {
  const all = LEGAL_PAGE_SLUGS.map((slug) => DEFAULT_LEGAL_PAGES[slug].sections.map((s) => `${s.heading}\n${s.body}`).join("\n")).join("\n");
  const text = (slug) => DEFAULT_LEGAL_PAGES[slug].sections.map((s) => `${s.heading}\n${s.body}`).join("\n");
  assert.equal(DEFAULT_LEGAL_PAGES.terms.title, "Terms of Service");
  assert.equal(DEFAULT_LEGAL_PAGES.refund.title, "Refund Policy and Fees & Pricing");
  for (const slug of LEGAL_PAGE_SLUGS) assert.equal(DEFAULT_LEGAL_PAGES[slug].lastUpdated, "2026-02-23", slug);
  assert.equal(DEFAULT_LEGAL_PAGES.terms.sections[0].heading, "Agreement to Terms");
  assert.match(text("terms"), /^Agreement to Terms\nWelcome to Catalance\. By accessing our website/);
  assert.equal(DEFAULT_LEGAL_PAGES.privacy.sections.length, 12);
  assert.doesNotMatch(all, /<[a-z/]/i);
  assert.doesNotMatch(all, /&(?:apos|quot|amp|nbsp);/);
});

test("legal page: validate cleans, refuses HTML and empty parts; normalize keeps the good sections", () => {
  const { value, errors } = validateLegalPage({ title: " Terms ", lastUpdated: "2027-03-01", sections: [{ heading: " One ", body: "Line one\r\n\r\n\r\n- a bullet  " }] }, "terms");
  assert.deepEqual(errors, []);
  assert.deepEqual(value, { title: "Terms", lastUpdated: "2027-03-01", sections: [{ heading: "One", body: "Line one\n\n- a bullet" }] });

  const bad = validateLegalPage({ title: "", lastUpdated: "soon", sections: [{ heading: "", body: "<script>alert(1)</script>" }] }, "terms");
  assert.deepEqual(bad.errors.map((error) => error.field), ["title", "lastUpdated", "sections.0.heading", "sections.0.body"]);
  assert.equal(validateLegalPage({ sections: [] }, "terms").errors[0].field, "sections");
  assert.equal(validateLegalPage({}, "nope").errors[0].field, "page");
  // Text that only mentions "<" is fine (not a tag).
  assert.deepEqual(validateLegalPage({ sections: [{ heading: "Fees", body: "Projects < 1 lakh and 2 > 1" }] }, "fees").errors, []);

  const normalized = normalizeLegalPage({ title: "", sections: [{ heading: "Good", body: "Text" }, { heading: "", body: "lost" }] }, "privacy");
  assert.equal(normalized.title, DEFAULT_LEGAL_PAGES.privacy.title);
  assert.deepEqual(normalized.sections, [{ heading: "Good", body: "Text" }]);
  assert.deepEqual(normalizeLegalPage({ sections: [{ heading: "", body: "" }] }, "fees").sections.length, DEFAULT_LEGAL_PAGES.fees.sections.length);
});

test("public payloads carry only public fields; calls fall back to the WhatsApp number", () => {
  const info = toPublicSiteInfo({ businessName: "Example LLP", callNumber: "" }, { marketplacePublic: true });
  assert.deepEqual(Object.keys(info).sort(), ["address", "businessName", "callNumber", "campusPublic", "email", "gstin", "hours", "marketplacePublic", "whatsappNumber"]);
  assert.equal(info.businessName, "Example LLP");
  assert.equal(info.callNumber, DEFAULT_BUSINESS.whatsappNumber);
  assert.equal(info.marketplacePublic, true);
  assert.equal(info.campusPublic, true);
  assert.equal(toPublicSiteInfo(null, null).marketplacePublic, true);

  const page = toPublicLegalPage("refund", null, null);
  assert.equal(page.slug, "refund");
  assert.equal(page.title, DEFAULT_LEGAL_PAGES.refund.title);
  // round 8 (lead): not saved yet, so the website shows the old page; no business name, no business block.
  assert.equal(page.custom, false);
  assert.equal(page.business, null);
  const saved = toPublicLegalPage("refund", { title: "Refunds", sections: [{ heading: "One", body: "Text" }] }, { businessName: "Example LLP", gstin: "07ABCDE1234F1Z5" });
  assert.equal(saved.custom, true);
  assert.deepEqual(Object.keys(saved.business).sort(), ["address", "businessName", "email", "gstin"]);
  assert.equal(saved.business.gstin, "07ABCDE1234F1Z5");
});

// ---------------------------------------------------------------- store

test("store: defaults first, save keeps a copy of the defaults, history names the admin, restore goes back", async () => {
  const prisma = fakePrisma();
  const versions = fakeVersions();
  const store = storeFor("business", prisma, versions);
  let state = await store.get();
  assert.equal(state.isDefault, true);
  assert.deepEqual(state.value, { ...DEFAULT_BUSINESS });
  assert.deepEqual(state.defaults, { ...DEFAULT_BUSINESS });

  state = await store.set({ ...DEFAULT_BUSINESS, businessName: "Catalance LLP" }, { userId: "admin-1", note: "LLP registered" });
  assert.equal(state.isDefault, false);
  assert.equal(state.value.businessName, "Catalance LLP");
  assert.equal(prisma.rows.get("site_business").value.businessName, "Catalance LLP");
  const history = await store.history();
  assert.equal(history.length, 1);
  assert.equal(history[0].note, "Defaults before the first change");
  assert.equal(history[0].createdByName, "Admin One");

  await assert.rejects(() => store.set({ email: "bad" }), (error) => error instanceof SiteSettingError && error.statusCode === 400 && error.errors[0].field === "email");

  state = await store.restore(history[0].id, { userId: "admin-1" });
  assert.equal(state.value.businessName, DEFAULT_BUSINESS.businessName);
  assert.equal(versions.rows[0].note, "Before: Restored the copy from 2027-01-02");
  assert.equal(versions.rows[0].value.businessName, "Catalance LLP", "the restore can itself be undone");
  await assert.rejects(() => store.restore("nope"), (error) => error.statusCode === 404);
});

test("store: a copy of another setting cannot be restored here; read() never throws", async () => {
  const versions = fakeVersions();
  const prisma = fakePrisma();
  const switches = storeFor("switches", prisma, versions);
  const terms = storeFor("legal-terms", prisma, versions);
  await switches.set({ marketplacePublic: true });
  const [copy] = await switches.history();
  await assert.rejects(() => terms.restore(copy.id), (error) => error.statusCode === 404);
  assert.deepEqual(await switches.read({ fresh: true }), { marketplacePublic: true, campusPublic: true });

  const broken = createSiteSettingStore({ key: "site_switches", validate: validateSwitches, normalize: normalizeSwitches, prisma: null, versions, logger: quiet });
  assert.deepEqual(await broken.read(), { ...DEFAULT_SWITCHES });
  await assert.rejects(() => broken.get(), (error) => error.statusCode === 503);
});

test("settings registry: seven names, distinct keys", () => {
  const names = Object.keys(SITE_SETTINGS);
  assert.deepEqual(names, ["business", "switches", "legal-terms", "legal-privacy", "legal-refund", "legal-fees", "legal-security"]);
  assert.equal(new Set(names.map((name) => SITE_SETTINGS[name].key)).size, names.length);
  assert.equal(isSiteSettingName("legal-terms"), true);
  assert.equal(isSiteSettingName("toString"), false);
  assert.equal(isSiteSettingName("site_content"), false);
});

// ---------------------------------------------------------------- routes

const withServer = async (mount, run) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "ADMIN" };
    next();
  });
  mount(app);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

const storesOn = (prisma, versions) => {
  const stores = new Map();
  return (name) => {
    if (!stores.has(name)) stores.set(name, storeFor(name, prisma, versions));
    return stores.get(name);
  };
};

test("public routes: site info and legal pages, cached, public fields only, 404 for unknown pages", async () => {
  const prisma = fakePrisma();
  const getSettingStore = storesOn(prisma, fakeVersions());
  await getSettingStore("business").set({ ...DEFAULT_BUSINESS, businessName: "Example LLP" }, { userId: "admin-1" });
  await withServer(
    (app) => app.use("/site-content", createPublicSiteContentRouter({ getSettingStore })),
    async (base) => {
      let response = await fetch(`${base}/site-content/site-info`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /max-age=60/);
      let body = await response.json();
      assert.equal(body.data.businessName, "Example LLP");
      assert.equal(body.data.marketplacePublic, true);
      assert.equal(JSON.stringify(body).includes("updatedById"), false);

      response = await fetch(`${base}/site-content/legal/terms`);
      body = await response.json();
      assert.equal(body.data.title, DEFAULT_LEGAL_PAGES.terms.title);
      assert.equal(body.data.custom, false, "not saved: the website keeps the old page");
      assert.equal(body.data.business.businessName, "Example LLP");

      await getSettingStore("legal-terms").set({ ...DEFAULT_LEGAL_PAGES.terms, title: "Terms" }, { userId: "admin-1" });
      getSettingStore("legal-terms").clearCache?.();
      body = await (await fetch(`${base}/site-content/legal/terms`)).json();
      assert.equal(body.data.custom, true, "saved in admin: the website shows the saved text");
      assert.equal(body.data.title, "Terms");

      response = await fetch(`${base}/site-content/legal/cookies`);
      assert.equal(response.status, 404);
    },
  );
});

test("admin routes: get, save with errors, restore, unknown name", async () => {
  const prisma = fakePrisma();
  const getSettingStore = storesOn(prisma, fakeVersions());
  await withServer(
    (app) => app.use("/admin/site-content", createAdminSiteContentRouter({ getSettingStore })),
    async (base) => {
      const url = `${base}/admin/site-content/settings/switches`;
      const json = (method, payload) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      let body = await (await fetch(url)).json();
      assert.equal(body.data.name, "switches");
      assert.equal(body.data.isDefault, true);
      assert.deepEqual(body.data.value, { marketplacePublic: true, campusPublic: true });
      assert.deepEqual(body.data.history, []);

      let response = await fetch(url, json("PUT", { value: { marketplacePublic: "on" } }));
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errors[0].field, "marketplacePublic");

      response = await fetch(url, json("PUT", { value: { marketplacePublic: false, campusPublic: false }, note: "launch check" }));
      body = await response.json();
      assert.deepEqual(body.data.value, { marketplacePublic: false, campusPublic: false });
      assert.equal(body.data.history.length, 1);

      response = await fetch(`${url}/restore`, json("POST", { versionId: body.data.history[0].id }));
      body = await response.json();
      assert.deepEqual(body.data.value, { marketplacePublic: true, campusPublic: true });

      const legal = await (await fetch(`${base}/admin/site-content/settings/legal-refund`)).json();
      assert.equal(legal.data.value.title, DEFAULT_LEGAL_PAGES.refund.title);
      assert.equal(legal.data.limits.sections.max, 40);

      response = await fetch(`${base}/admin/site-content/settings/nope`);
      assert.equal(response.status, 404);
    },
  );
});
