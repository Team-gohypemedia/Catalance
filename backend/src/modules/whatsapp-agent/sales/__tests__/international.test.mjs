// Round 8 (B4), senior's item 3.8: clients outside India see their currency at the admin's rate, still pay
// in rupees, and pay no GST only when the admin's export switch is on. Pure rules, the setting and its
// History/Restore. Fakes only: no database, no network. Phone numbers are made up.

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  DEFAULT_INTERNATIONAL,
  callingCodeOf,
  displayCurrency,
  formatLocal,
  formatRate,
  gstDecision,
  internationalConfig,
  internationalQuestion,
  isForeignPhone,
  isPayLinkMessage,
  localizeMessage,
  localizePriceText,
  regionFromPhone,
  regionFromText,
  resolveRegion,
  stripGstWords,
  toLocalAmount,
} from "../international.js";
import { DEFAULT_SETTINGS, createMemorySettingsStore, validateSetting } from "../settings.js";
import { createSalesAdminRouter } from "../admin-router.js";
import { buildButtons, buildText } from "../../whatsapp-payloads.js";

const UAE = "971500000001";
const US = "14150000001";
const INDIA = "919000000001";
const SOMEWHERE = "6123456789012"; // a code that is not in the list

const withRates = (patch = {}) =>
  internationalConfig({
    ...DEFAULT_INTERNATIONAL,
    currencies: DEFAULT_INTERNATIONAL.currencies.map((row) =>
      row.code === "AED" ? { ...row, rate: 22.7 } : row.code === "USD" ? { ...row, rate: 85 } : { ...row }
    ),
    ...patch,
  });

// ------------------------------------------------------------------ who is outside India
test("who is outside India: a number without +91 is; a 10 digit Indian mobile is not; the longest code wins", () => {
  assert.equal(isForeignPhone(INDIA), false);
  assert.equal(isForeignPhone("9000000001"), false, "an Indian mobile saved without +91");
  assert.equal(isForeignPhone(UAE), true);
  assert.equal(isForeignPhone(`00${UAE}`), true);
  assert.equal(isForeignPhone("+1 415 000 0001"), true);
  assert.equal(isForeignPhone("12345"), false, "too short to be real: nothing changes");
  const config = withRates();
  assert.equal(callingCodeOf(UAE, config.countries), "971");
  assert.equal(callingCodeOf(US, config.countries), "1");
  assert.equal(callingCodeOf(INDIA, config.countries), null);
  assert.deepEqual(
    { ...regionFromPhone(UAE, config) },
    { outside: true, source: "phone", callingCode: "971", currency: "AED", country: "United Arab Emirates" }
  );
  const unknown = regionFromPhone(SOMEWHERE, config);
  assert.equal(unknown.outside, true);
  assert.equal(unknown.currency, null, "outside India but no currency listed: rupees only");
  assert.equal(regionFromPhone(INDIA, config).outside, false);
});

test("who is outside India: what the client says (their country or currency) wins over the number and is kept", () => {
  const config = withRates();
  assert.equal(regionFromText("I am based in Dubai", config).currency, "AED");
  assert.equal(regionFromText("Dubai se hoon", config).currency, "AED");
  assert.equal(regionFromText("can I pay in dollars?", config).currency, "USD");
  assert.equal(regionFromText("budget is $500", config).currency, "USD");
  assert.equal(regionFromText("I live abroad", config).outside, true);
  assert.equal(regionFromText("I live abroad", config).currency, null);
  assert.equal(regionFromText("I'm in India", config).outside, false);
  assert.equal(regionFromText("a website for my bakery", config), null);
  assert.equal(regionFromText("my bank is State Bank of India", config), null, "a name with India in it says nothing");
  assert.equal(regionFromText("I want a website like a Dubai mall site", config), null, "a place without 'in' or 'from' says nothing");

  // An Indian number that says Dubai is outside India; a UAE number that says India is in India.
  const said = resolveRegion({ phone: INDIA, text: "I am in Dubai", config, now: Date.UTC(2027, 0, 2) });
  assert.equal(said.outside, true);
  assert.equal(said.currency, "AED");
  assert.equal(said.source, "text");
  const kept = resolveRegion({ phone: INDIA, stored: said, text: "ok thanks", config });
  assert.equal(kept.currency, "AED", "kept for the chat");
  assert.equal(resolveRegion({ phone: UAE, text: "I'm in India", config }).outside, false);
  // "abroad" on a UAE number: the currency comes from the number.
  assert.equal(resolveRegion({ phone: UAE, text: "I live abroad", config }).currency, "AED");
  assert.equal(resolveRegion({ phone: INDIA, text: "hi", config }).outside, false);
});

// ------------------------------------------------------------------ money in their currency
test("their currency: only with a rate; rounded to the admin's step; the rupee amount stays", () => {
  const config = withRates();
  const aed = displayCurrency({ outside: true, currency: "AED" }, config);
  assert.equal(aed.code, "AED");
  assert.equal(displayCurrency({ outside: true, currency: "GBP" }, config), null, "no rate: rupees only");
  assert.equal(displayCurrency({ outside: false, currency: "AED" }, config), null);
  assert.equal(displayCurrency({ outside: true, currency: "AED" }, internationalConfig()), null, "the starter rows have no rate");
  assert.equal(toLocalAmount(28000, aed), 1230, "28000 / 22.7 = 1233.5, nearest 10");
  assert.equal(toLocalAmount(28000, { rate: 85, roundTo: 5 }), 330);
  assert.equal(toLocalAmount(100, { rate: 85, roundTo: 100 }), 1, "never 0 for a real amount");
  assert.equal(formatLocal(1230, aed), "AED 1,230");
  assert.equal(formatLocal(1250, { symbol: "$" }), "$1,250");
  assert.equal(formatRate(aed), "₹22.7");
  assert.equal(formatRate({ rate: null }), "");
});

test("GST: none only when the admin's switch is on and the client is outside India", () => {
  const off = withRates();
  const on = withRates({ noGstExport: true });
  assert.deepEqual(gstDecision({ region: { outside: true }, config: off }), { exempt: false, rate: 0.18, reason: null });
  assert.deepEqual(gstDecision({ region: { outside: true }, config: on }), { exempt: true, rate: 0, reason: "export" });
  assert.deepEqual(gstDecision({ region: { outside: false }, config: on }), { exempt: false, rate: 0.18, reason: null });
  assert.equal(gstDecision({ region: null, config: on }).exempt, false);
});

test("texts: GST words go (English, Hinglish, Hindi); each rupee price shows their currency first", () => {
  assert.deepEqual(stripGstWords("Your price: *₹28,000* + 18% GST."), { text: "Your price: *₹28,000*.", stripped: true });
  assert.equal(stripGstWords("Pay *₹6,608* (with GST) to start").text, "Pay *₹6,608* to start");
  assert.equal(stripGstWords("Aapki keemat: *₹5,000* + 18% GST").text, "Aapki keemat: *₹5,000*");
  assert.equal(stripGstWords("*₹5,900* (GST ke saath)").text, "*₹5,900*");
  assert.equal(stripGstWords("*₹5,900* (GST सहित)").text, "*₹5,900*");
  assert.equal(stripGstWords("A website for ₹20,000").stripped, false);

  const aed = withRates().currencies.find((row) => row.code === "AED");
  const shown = localizePriceText("Your price: *₹28,000* + 18% GST.", { currency: aed, noGst: true, noGstNote: "No GST: export of services." });
  assert.equal(shown.text, "Your price: *AED 1,230 (₹28,000)*.\n\nNo GST: export of services.");
  assert.equal(shown.converted, 1);
  // GST kept (switch off): only the currency.
  assert.equal(localizePriceText("Your price: *₹28,000* + 18% GST.", { currency: aed }).text, "Your price: *AED 1,230 (₹28,000)* + 18% GST.");
  assert.equal(localizePriceText("₹1.5 lakh", { currency: aed }).text, "AED 6,610 (₹1.5 lakh)");
  assert.equal(localizePriceText("already *AED 1,230 (₹28,000)*", { currency: aed }).text, "already *AED 1,230 (₹28,000)*", "never twice");
  // No note twice, and never past the limit.
  assert.equal(localizePriceText("₹100 + GST. No GST: export of services.", { noGst: true, noGstNote: "No GST: export of services." }).text, "₹100. No GST: export of services.");
  assert.equal(localizePriceText("₹28,000", { currency: aed, maxLength: 10 }).text, "₹28,000", "too long: left as it was");
});

test("messages: only the body changes; buttons keep their words; the pay link gets the card note; the first note once", () => {
  const aed = withRates().currencies.find((row) => row.code === "AED");
  const card = buildButtons({ body: "Your price: *₹28,000* + 18% GST.", buttons: [{ id: "wa_accept:28000", title: "Accept ₹28,000" }] });
  const result = localizeMessage(card, { currency: aed, noGst: true, noGstNote: "No GST: export of services.", rateNote: "Shown in AED at our rate.", firstNote: true });
  assert.match(result.message.interactive.body.text, /^Your price: \*AED 1,230 \(₹28,000\)\*\.\n\nNo GST: export of services\.\n\nShown in AED at our rate\.$/);
  assert.equal(result.message.interactive.action.buttons[0].reply.title, "Accept ₹28,000", "buttons unchanged");
  assert.equal(result.noted, true);
  assert.equal(localizeMessage(card, { currency: aed, rateNote: "Shown in AED.", firstNote: false }).noted, false);

  const pay = {
    type: "interactive",
    interactive: { type: "cta_url", body: { text: "Pay *₹5,600* to start." }, action: { name: "cta_url", parameters: { display_text: "Pay now", url: "https://rzp.io/i/abc123" } } },
  };
  assert.equal(isPayLinkMessage(pay), true);
  assert.equal(isPayLinkMessage(buildText("https://rzp.io/i/abc123")), false);
  const paid = localizeMessage(pay, { currency: aed, payNote: "You pay in rupees. Cards from outside India work." });
  assert.equal(paid.message.interactive.body.text, "Pay *AED 250 (₹5,600)* to start.\n\nYou pay in rupees. Cards from outside India work.");
  // Nothing to do (India, or rupees only and GST kept): the same object back.
  const plain = buildText("Your price: *₹28,000* + 18% GST.");
  assert.equal(localizeMessage(plain, {}).message, plain);
  assert.equal(localizeMessage({ type: "template", template: { name: "x" } }, { currency: aed }).converted, 0);
});

test("questions: paying in another currency, international cards, and GST for a client who pays none", () => {
  const config = withRates();
  const abroad = { outside: true, currency: "AED" };
  assert.deepEqual(internationalQuestion("Can I pay in AED?", { region: abroad, config }), { kind: "currency", currency: "AED" });
  assert.deepEqual(internationalQuestion("can i pay in dollars", { region: null, config }), { kind: "currency", currency: "USD" });
  assert.deepEqual(internationalQuestion("Do you accept international cards?", { config }), { kind: "card", currency: null });
  assert.deepEqual(internationalQuestion("Can I pay by card?", { region: abroad, config }), { kind: "card", currency: null });
  assert.equal(internationalQuestion("Can I pay by card?", { region: { outside: false }, config }), null, "an Indian client's card question is not this");
  assert.deepEqual(internationalQuestion("Is GST added?", { region: abroad, config, exempt: true }), { kind: "gst", currency: null });
  assert.equal(internationalQuestion("Is GST added?", { region: abroad, config, exempt: false }), null);
  assert.equal(internationalQuestion("I need a website for my shop", { config }), null);
  assert.equal(internationalQuestion("AED", { config }), null, "not a question");
});

// ------------------------------------------------------------------ the setting
test("setting: starter rows have no rate, both switches off; rates and codes are checked in plain words", () => {
  const value = DEFAULT_SETTINGS.international;
  assert.deepEqual(value.currencies.map((row) => [row.code, row.rate]), [["AED", null], ["USD", null], ["GBP", null], ["EUR", null]]);
  assert.equal(value.noGstExport, false);
  assert.equal(value.internationalCards, false);
  assert.equal(validateSetting("international", value).ok, true);

  const saved = validateSetting("international", {
    ...value,
    currencies: [{ code: "aed", symbol: "AED", rate: "₹22.70", roundTo: "10" }, { code: "USD", symbol: "$", rate: "", roundTo: 5 }],
    countries: [{ callingCode: "+971", currency: "aed", name: "UAE", words: "Dubai, UAE" }],
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.errors));
  assert.deepEqual(saved.value.currencies[0], { code: "AED", symbol: "AED", rate: 22.7, roundTo: 10 });
  assert.equal(saved.value.currencies[1].rate, null);
  assert.deepEqual(saved.value.countries[0], { callingCode: "971", currency: "AED", name: "UAE", words: ["dubai", "uae"] });

  const india = validateSetting("international", { ...value, countries: [{ callingCode: "91", currency: "USD", name: "India", words: [] }] });
  assert.equal(india.ok, false);
  assert.match(india.errors.map((error) => error.message).join(" "), /\+91 is India/);
  const missing = validateSetting("international", { ...value, countries: [{ callingCode: "65", currency: "SGD", name: "Singapore", words: [] }] });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.map((error) => error.message).join(" "), /add SGD to the currencies first/);
  const twice = validateSetting("international", { ...value, currencies: [...value.currencies, { code: "AED", symbol: "AED", rate: 20, roundTo: 1 }] });
  assert.equal(twice.ok, false);
  const negative = validateSetting("international", { ...value, currencies: [{ code: "AED", symbol: "AED", rate: -2, roundTo: 1 }] });
  assert.equal(negative.ok, false);
  const dash = validateSetting("international", { ...value, currencies: [{ code: "AED", symbol: "A-D", rate: 20, roundTo: 1 }] });
  assert.equal(dash.ok, false);
});

// ------------------------------------------------------------------ admin API: Save, History, Restore
const memoryVersions = () => {
  const rows = [];
  let seq = 0;
  return {
    rows,
    save: async ({ scope, value, note, userId }) => {
      seq += 1;
      rows.unshift({ id: `v${seq}`, scope, value: structuredClone(value), note, createdById: userId, createdAt: new Date(Date.UTC(2027, 0, 2, 0, seq)) });
      return `v${seq}`;
    },
    list: async (scope) => rows.filter((row) => row.scope === scope).map(({ value: _value, ...rest }) => rest),
    get: async (id) => rows.find((row) => row.id === id) || null,
  };
};

const startApp = async ({ settings, versions }) => {
  const app = express();
  const fakeAuth = (req, _res, next) => ((req.user = { id: "admin1", role: "ADMIN" }), next());
  app.use("/admin", createSalesAdminRouter({ getPrisma: async () => ({ whatsAppLead: {} }), getSettings: () => settings, auth: [fakeAuth], versions, getBotTexts: async () => null }));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/admin`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("admin API: International clients save keeps a copy first; History lists; Restore puts one back (and can be undone); Reset keeps one", async () => {
  const settings = createMemorySettingsStore();
  const versions = memoryVersions();
  const app = await startApp({ settings, versions });
  try {
    const listed = await app.call("GET", "/settings");
    assert.equal(listed.json.data.settings.international.noGstExport, false);

    const next = { ...DEFAULT_SETTINGS.international, noGstExport: true, currencies: DEFAULT_SETTINGS.international.currencies.map((row) => (row.code === "AED" ? { ...row, rate: 22.7 } : row)) };
    const saved = await app.call("PUT", "/settings/international", { value: next });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.data.value.noGstExport, true);
    assert.equal(versions.rows.length, 1);
    assert.equal(versions.rows[0].scope, "international");
    assert.equal(versions.rows[0].note, "Before a change");
    assert.equal(versions.rows[0].value.noGstExport, false, "the copy is the setting before the change");

    const bad = await app.call("PUT", "/settings/international", { value: { ...next, countries: [{ callingCode: "91", currency: "AED", name: "x", words: [] }] } });
    assert.equal(bad.status, 400);
    assert.equal(versions.rows.length, 1, "a refused change keeps no copy");

    const history = await app.call("GET", "/settings/international/versions");
    assert.deepEqual(history.json.data.versions.map((row) => row.id), ["v1"]);
    assert.equal("value" in history.json.data.versions[0], false, "the list never sends the values");

    const restored = await app.call("POST", "/settings/international/versions/v1/restore");
    assert.equal(restored.status, 200);
    assert.equal(restored.json.data.value.noGstExport, false);
    assert.equal((await settings.get("international")).noGstExport, false);
    assert.equal(versions.rows[0].note, "Before restore");
    assert.equal(versions.rows[0].value.noGstExport, true, "the restore can be undone");
    assert.equal((await app.call("POST", "/settings/international/versions/nope/restore")).status, 404);

    await versions.save({ scope: "refunds", value: {}, note: "other", userId: "admin1" });
    const other = versions.rows[0].id;
    assert.equal((await app.call("POST", `/settings/international/versions/${other}/restore`)).status, 404, "a copy of another setting is never restored here");

    const reset = await app.call("POST", "/settings/international/reset");
    assert.equal(reset.status, 200);
    assert.equal(versions.rows.find((row) => row.scope === "international").note, "Before reset to defaults");
  } finally {
    await app.close();
  }
});
