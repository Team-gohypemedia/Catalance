// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.7 and section 7): the rule behind
// Admin → WhatsApp Bot Control → Messages → "Translations to update (N)". Pure helpers, no I/O.
// Run from the repo root: node --test src/shared/lib/__tests__/bot-translation-status.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  cleanMessageDates,
  splitTextKey,
  stampMessageDates,
  TRANSLATION_LANGS,
  TRANSLATION_STATE_TEXT,
  translationState,
  translationsToUpdate,
} from "../bot-translation-status.js";

const ENTRY = { key: "menu.btn_new", label: "Button: start a project", group: "menu", text: "Start a project", hinglish: "Project shuru karein", hi: "प्रोजेक्ट शुरू करें", optional: false };
const NO_BUILT_IN = { key: "other.note", label: "A note", group: "other", text: "A note", hinglish: "", hi: "", optional: false };
const OPTIONAL = { ...ENTRY, key: "menu.extra", optional: true };
const D1 = "2027-01-01T10:00:00.000Z";
const D2 = "2027-01-02T10:00:00.000Z";

test("keys and dates: language keys split; only valid dates of known keys are kept", () => {
  assert.deepEqual(TRANSLATION_LANGS, ["hinglish", "hi"]);
  assert.deepEqual(splitTextKey("hinglish:menu.btn_new"), { lang: "hinglish", key: "menu.btn_new" });
  assert.deepEqual(splitTextKey("menu.btn_new"), { lang: "en", key: "menu.btn_new" });
  assert.deepEqual(cleanMessageDates({ "menu.btn_new": "2027-01-01T10:00:00Z", "hi:menu.btn_new": "nope", "x.y": D1, "": D1 }, (key) => key === "menu.btn_new"), { "menu.btn_new": D1 });
  assert.deepEqual(cleanMessageDates(null), {});
  assert.deepEqual(cleanMessageDates(["a"]), {});
});

test("stampMessageDates: changed texts get now; a newer 'Still right' counts for Hinglish / Hindi only, never after now", () => {
  const now = Date.parse("2027-01-03T10:00:00Z");
  const out = stampMessageDates({
    before: { "menu.btn_new": "Begin", "hi:menu.btn_new": "शुरू" },
    after: { "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, // the Hindi text went back to the built-in one
    dates: { "menu.btn_new": D1 },
    claimed: { "menu.btn_new": D2, "hi:other.note": "2027-01-02T12:00:00Z", "hinglish:other.note": "2030-01-01T00:00:00Z" },
    now,
  });
  assert.deepEqual(out, {
    "menu.btn_new": new Date(now).toISOString(),
    "hinglish:menu.btn_new": new Date(now).toISOString(),
    "hi:menu.btn_new": new Date(now).toISOString(),
    "hi:other.note": "2027-01-02T12:00:00.000Z",
    "hinglish:other.note": new Date(now).toISOString(),
  });
  // An older claim never moves a stored date back.
  assert.deepEqual(stampMessageDates({ dates: { "hi:menu.btn_new": D2 }, claimed: { "hi:menu.btn_new": D1 }, now }), { "hi:menu.btn_new": D2 });
  assert.deepEqual(stampMessageDates({ now }), {}, "nothing changed: no dates");
});

test("translationState: up to date, older, old built-in text, changed before dates were kept", () => {
  const S = (messages, dates, lang = "hinglish", entry = ENTRY) => translationState(entry, lang, messages, dates);
  // English never changed: nothing is older.
  assert.equal(S({}, {}), null);
  assert.equal(S({ "hinglish:menu.btn_new": "Shuru karo" }, {}), null);
  // The team's translation, English changed after it.
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, { "menu.btn_new": D2, "hinglish:menu.btn_new": D1 }), "older");
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, { "menu.btn_new": D1, "hinglish:menu.btn_new": D2 }), null);
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, { "menu.btn_new": D2 }), "older", "the translation has no date: older than a dated English text");
  // The built-in translation next to a changed English text.
  assert.equal(S({ "menu.btn_new": "Start now" }, { "menu.btn_new": D2 }), "old_builtin");
  assert.equal(S({ "menu.btn_new": "Start now" }, {}), "old_builtin", "English changed before dates were kept: flagged to be safe");
  assert.equal(S({ "menu.btn_new": "Start now" }, { "menu.btn_new": D1, "hinglish:menu.btn_new": D2 }), null, "checked ('Still right') after the English change");
  assert.equal(S({ "menu.btn_new": "Start now" }, { "menu.btn_new": D2 }, "hinglish", NO_BUILT_IN), null, "no built-in translation: the chat gets the English text");
  // Both changed before dates were kept: not known which one is newer.
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, {}), "no_date");
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "Shuru karo" }, { "hinglish:menu.btn_new": D1 }), null, "checked once: the date starts from then");
  // English set back to the built-in text after a dated change: the team's translation is older than that.
  assert.equal(S({ "hinglish:menu.btn_new": "Shuru karo" }, { "menu.btn_new": D2, "hinglish:menu.btn_new": D1 }), "older");
  // An emptied translation is the built-in one; an optional text the team emptied is left out everywhere.
  assert.equal(S({ "menu.btn_new": "Start now", "hinglish:menu.btn_new": "  " }, { "menu.btn_new": D2 }), "old_builtin");
  assert.equal(S({ "menu.extra": "" }, { "menu.extra": D2 }, "hinglish", OPTIONAL), null);
  assert.equal(S({ "menu.extra": "Extra", "hinglish:menu.extra": "" }, { "menu.extra": D2 }, "hinglish", OPTIONAL), null);
  // Not a translation language, or no entry.
  assert.equal(S({ "menu.btn_new": "Start now" }, {}, "en"), null);
  assert.equal(translationState(null, "hi", {}, {}), null);
});

test("translationsToUpdate: the texts to update in catalog order, with each language's state; plain words for the page", () => {
  const catalog = [ENTRY, NO_BUILT_IN, OPTIONAL];
  const messages = { "menu.btn_new": "Start now", "hi:menu.btn_new": "नया प्रोजेक्ट", "other.note": "Changed note" };
  const dates = { "menu.btn_new": D2, "hi:menu.btn_new": D1, "other.note": D2 };
  assert.deepEqual(translationsToUpdate({ catalog, messages, dates }), [{ key: "menu.btn_new", label: "Button: start a project", group: "menu", langs: { hinglish: "old_builtin", hi: "older" } }]);
  assert.deepEqual(translationsToUpdate({ catalog, messages: {}, dates: {} }), []);
  assert.deepEqual(translationsToUpdate(), []);
  for (const state of ["older", "old_builtin", "no_date"]) assert.ok(TRANSLATION_STATE_TEXT[state] && !/[—–]/.test(TRANSLATION_STATE_TEXT[state]), state);
  assert.equal(TRANSLATION_STATE_TEXT.old_builtin, "Old built-in text");
});
