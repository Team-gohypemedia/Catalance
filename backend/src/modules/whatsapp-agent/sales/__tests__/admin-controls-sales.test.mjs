// Senior's "Admin Controls Needed" (28 Dec), the Sales Bot half: its texts in Bot Control (sales.*),
// the plan line from "proposal.plan", the price rows' own includes lists, the ad spend note, sample
// links before the pay link, company details from the admin only, experts max shown, no dashes or
// emojis. Fakes only: no DB, no network, no model.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { ANSWERS, LABELS, getAnswer } from "../answers.js";
import { DEFAULT_PRICE_ROWS } from "../constants.js";
import { buildPlanOptions, planText, tailorPlanOptions } from "../options-api.js";
import { adSpendNoteOf, defaultIncludes, formatIncludes, stripAdSpendNote, tailorIncludes } from "../plan-includes.js";
import { installments } from "../pricing.js";
import { buildProposal, buildProposalTitle } from "../proposal-doc.js";
import { buildReceiptEmail } from "../receipt.js";
import { validateSetting } from "../settings.js";
import { SALES_MESSAGE_GROUPS, SALES_MESSAGES, SALES_TRANSLATIONS } from "../sales-messages.js";
import {
  adminTemplate,
  createBotSettingsReader,
  createBotTextsReader,
  currentBotTexts,
  expertsMaxShownOf,
  salesBuiltIn,
  salesLabel,
  salesText,
  withBotTextsScope,
} from "../bot-texts.js";
import { createSalesScheduler } from "../followups.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createSalesPaymentsRouter, publicCompany } from "../payments-router.js";
import { createPrepaymentService } from "../payments.js";
import { KIND_LIMITS, MESSAGE_GROUPS, createTexts, messageKeys, validateMessages } from "../../brain/messages.js";
import { toClientText } from "../../plain-words.js";
import { PHONE, allText, bodyOf, ctaUrl, setupSales, startSales } from "./flow-fakes.helper.mjs";
import { callbackQuery, createClock, createFakePrisma, createFakeRazorpay, createFakeSettings, silentLogger } from "./payments-fakes.helper.mjs";

const LANGS = ["en", "hi", "hinglish"];
const DASH_RE = /[‐‑‒–—―−]|\s-\s|\d-\d/;
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{FE0F}\u{20E3}]/u;
const placeholders = (text) => [...String(text).matchAll(/\{([^{}\s]{1,40})\}/g)].map((m) => m[1]).sort();
const row = (id) => DEFAULT_PRICE_ROWS.find((r) => r.id === id);

// ------------------------------------------------------------------ Control 2: the catalog

test("sales catalog: unique sales.* keys, no clash with Bot Control keys, groups exist, limits and placeholders hold in every language", () => {
  const keys = SALES_MESSAGES.map((entry) => entry.key);
  assert.equal(new Set(keys).size, keys.length, "no duplicate key");
  assert.ok(keys.every((key) => key.startsWith("sales.")));
  const all = messageKeys();
  for (const key of keys) assert.equal(all.filter((k) => k === key).length, 1, `${key} is in the Bot Control catalog once`);
  const groups = new Set([...MESSAGE_GROUPS.map((g) => g.id), ...SALES_MESSAGE_GROUPS.map((g) => g.id)]);
  for (const entry of SALES_MESSAGES) {
    assert.ok(groups.has(entry.group), `${entry.key}: group ${entry.group}`);
    assert.ok(KIND_LIMITS[entry.kind], `${entry.key}: kind ${entry.kind}`);
    const vars = [...(entry.vars || [])].sort();
    for (const lang of LANGS) {
      const text = salesBuiltIn(entry.key, lang);
      assert.ok(text.length <= KIND_LIMITS[entry.kind], `${entry.key} (${lang}) fits ${entry.kind}`);
      if (["button", "cta", "header", "footer", "label", "row", "section"].includes(entry.kind)) assert.ok(!text.includes("\n"), `${entry.key} (${lang}) is one line`);
      assert.deepEqual([...new Set(placeholders(text))], [...new Set(placeholders(entry.text))], `${entry.key} (${lang}): same placeholders as English`);
      for (const name of placeholders(text)) assert.ok(vars.includes(name), `${entry.key}: {${name}} is declared`);
      assert.doesNotMatch(text, DASH_RE, `${entry.key} (${lang}): no dashes`);
      assert.doesNotMatch(text, EMOJI_RE, `${entry.key} (${lang}): no emojis`);
      assert.doesNotMatch(text, /talk to an expert/i, entry.key);
    }
  }
  for (const lang of ["hi", "hinglish"]) {
    for (const key of Object.keys(SALES_TRANSLATIONS[lang])) assert.ok(keys.includes(key), `${lang} ${key} has an English entry`);
  }
  assert.equal(salesBuiltIn("sales.btn_talk", "en"), "Talk to a human");
  assert.equal(salesBuiltIn("sales.ad_spend", "en"), "Ad spend is paid by you directly to Meta or Google.");
});

test("sales catalog: the built-in words are the answers.js words (one source); the admin can save a sales.* text", () => {
  let checked = 0;
  for (const { key } of SALES_MESSAGES) {
    const name = key.slice("sales.".length);
    for (const lang of LANGS) {
      let want = null;
      if (ANSWERS[name]) want = ANSWERS[name][lang];
      else if (name.startsWith("btn_") && LABELS[name.slice(4)]) want = LABELS[name.slice(4)][lang];
      if (want === null) continue;
      assert.equal(salesBuiltIn(key, lang), Array.isArray(want) ? want[0] : want, `${key} (${lang})`);
      checked += 1;
    }
  }
  assert.ok(checked >= 90, `${checked} texts compared`);
  const saved = validateMessages({ "sales.trust_intro": "Have a look first:", "sales.pay_button": "Pay {amount} now", "sales.paid": "Thanks {nope}" });
  assert.equal(saved.value["sales.trust_intro"], "Have a look first:");
  assert.equal(saved.value["sales.pay_button"], "Pay {amount} now");
  assert.ok(saved.errors.some((error) => /\{nope\}/.test(error)), "an unknown placeholder is refused on save");
});

test("bot-texts: a built-in text (any language) is not an override; an admin text wins in every language, filled like answers.js", () => {
  const builtIn = createTexts({}, "hi");
  assert.equal(adminTemplate(builtIn, "sales.paid"), null);
  assert.equal(salesText(builtIn, "sales.paid", "hi", { name: "Priya" }), salesBuiltIn("sales.paid", "hi").replace("{name}", "Priya"));
  // Round 4 (one language per chat): the admin's English text is for English chats; a Hindi chat gets the
  // team's own Hindi text ("hi:<key>"), else the built-in Hindi one (never the English edit).
  assert.equal(adminTemplate(createTexts({ "sales.paid": "Got it {name}, thank you! {plan}" }, "hi"), "sales.paid"), null);
  assert.equal(adminTemplate(createTexts({ "sales.paid": "Got it {name}, thank you! {plan}" }, "en"), "sales.paid"), "Got it {name}, thank you! {plan}");
  const admin = createTexts({ "sales.paid": "Thanks {name}!", "hi:sales.paid": "Got it {name}, thank you! {plan}" }, "hi");
  assert.equal(adminTemplate(admin, "sales.paid"), "Got it {name}, thank you! {plan}");
  assert.equal(salesText(admin, "sales.paid", "hi", { name: "Priya" }), `Got it Priya, thank you! ${getAnswer("payment_plan", "hi")}`);
  assert.equal(salesText(null, "sales.ok", "en"), "No problem.");
  const long = createTexts({ "sales.btn_talk": "Talk to a real person please" }, "en");
  assert.ok(salesLabel(long, "sales.btn_talk", "en").length <= 20);
  // a summary line whose placeholder is empty is dropped
  assert.equal(salesText(null, "sales.summary", "en", { service: "Website", business: "Cafe", details: "", style: "", choice: "Basic ₹12,000" }), "Here's what you told me:\n• Website: Cafe\n• Basic ₹12,000 + GST");
});

test("bot-texts readers: getBotTexts never throws (built in when the training is down); experts max shown: default 3, at most 5", async () => {
  const read = createBotTextsReader({ getLive: async () => ({ messages: { "sales.ok": "Sure thing." } }), createTexts });
  assert.equal((await read("en"))("sales.ok"), "Sure thing.");
  const down = createBotTextsReader({ getLive: async () => { throw new Error("db down"); }, createTexts });
  assert.equal((await down("hi"))("sales.ok"), salesBuiltIn("sales.ok", "hi"));
  assert.equal(await createBotTextsReader({})("en"), null);

  assert.equal(expertsMaxShownOf(null), 3);
  assert.equal(expertsMaxShownOf({ settings: { experts: {} } }), 3);
  assert.equal(expertsMaxShownOf({ settings: { experts: { maxShown: 4 } } }), 4);
  assert.equal(expertsMaxShownOf({ settings: { experts: { maxShown: 10 } } }), 5);
  assert.equal(expertsMaxShownOf({ settings: { experts: { maxShown: "x" } } }), 3);
  assert.deepEqual(await createBotSettingsReader({ getLive: async () => { throw new Error("down"); } })(), { expertsMaxShown: 3 });

  const inner = await withBotTextsScope(createTexts({}, "en"), async () => withBotTextsScope(null, async () => typeof currentBotTexts()));
  assert.equal(inner, "function", "an open scope is kept");
});

// ------------------------------------------------------------------ override reaches the client

const toProposal = async (s) => {
  await startSales(s);
  let out = [];
  for (const [text, id] of [["Website", "ws_svc:website"], ["Restaurant / Cafe", "ws_biz:restaurant"], ["Take orders", "ws_ans:goal:1"], ["Yes, add these", "ws_ans:must_haves:0"], ["Style 2", "ws_style:2"], ["Recommended ₹23,000", "ws_opt:recommended"]]) {
    ({ out } = await s.say(text, id));
  }
  return out;
};

test("in a turn (turn.t): the admin's sales.* texts and proposal.plan reach the chat; trust links once before the pay link", async () => {
  const brain = {
    messages: { "proposal.plan": "Pay 20% to start and the rest in two parts.", "sales.trust_intro": "Have a look first:", "sales.card_rating": "Rated {rating} of 5, {reviews}" },
  };
  const s = setupSales({
    brain,
    // round 4 (B1): "Send reviews and samples only when asked" off → they go just before the pay link.
    settingsOverrides: { links: { onlyWhenAsked: false, reviewsUrl: "https://g.page/r/abc", samples: { website: [{ title: "Cafe site", url: "https://cafe.example" }], app: [{ title: "Other", url: "https://app.example" }] } } },
  });
  const out = await toProposal(s);
  assert.match(bodyOf(out[0]), /^Here's what you told me:/);
  assert.equal(bodyOf(out[1]), "Have a look first:\nReviews: https://g.page/r/abc\nCafe site: https://cafe.example", "only this service's samples");
  assert.equal(ctaUrl(out[2]), "https://rzp.io/l/pp_1", "the trust message comes just before the pay link");
  assert.match(bodyOf(out[2]), /Pay 20% to start and the rest in two parts\./, "Bug 5: the plan line is Bot Control's proposal.plan");
  assert.doesNotMatch(bodyOf(out[2]), /40% when/);
  const created = s.platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.match(created.markdown, /Pay 20% to start and the rest in two parts\./, "the proposal page shows the same plan");
  assert.match(created.markdown, /\| Part \| Amount \| GST \| Total \|/, "the admin's plan words say when; the table has the amounts only");
  assert.equal((await s.lead()).brief.trustLinksFor, "proj_1");

  // the same proposal again (resend) → no second trust message
  const before = s.sender.outbox.length;
  await s.salesFlow.resendPayLink({ phone: PHONE, t: createTexts(brain.messages, "en"), lang: "en" });
  assert.ok(!s.sender.outbox.slice(before).some((entry) => /Have a look first/.test(bodyOf(entry))), "sent once per project");

  // expert cards in a turn: the admin's rating words, no star
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0], lead: null });
  const { out: cards } = await s.say("See experts", "ws_experts");
  assert.match(bodyOf(cards[0]), /Rated 4\.8 of 5, 12 reviews/);
  assert.doesNotMatch(allText(cards), /★/);
});

test("trust links: nothing is sent when neither the reviews link nor this service's samples are set", async () => {
  const s = setupSales({ settingsOverrides: { links: { samples: { app: [{ title: "App", url: "https://app.example" }] } } } });
  const out = await toProposal(s);
  assert.equal(ctaUrl(out[1]), "https://rzp.io/l/pp_1", "summary, then straight to the pay link");
  assert.doesNotMatch(allText(out), /Before you pay|app\.example/);
});

test("outside a turn (getBotTexts): onPaid and the expert cards use the admin's words; experts max shown from Bot Control", async () => {
  const messages = { "sales.paid": "Thanks {name}, we got it!" };
  const s = setupSales({
    extraDeps: {
      getBotTexts: async (lang) => createTexts(messages, lang),
      getBotSettings: async () => ({ expertsMaxShown: 4 }),
    },
  });
  await toProposal(s);
  const before = s.sender.outbox.length;
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0], lead: null });
  assert.match(bodyOf(s.sender.outbox[before]), /^Thanks Ravi, we got it!/);
  const { out } = await s.say("See experts", "ws_experts");
  assert.equal(out.length, 5, "4 cards (max shown 4) + the footer");
  assert.match(bodyOf(out[0]), /Rating 4\.8\/5 \(12 reviews\)/, "in a turn, turn.t (here: built in) decides");
});

test("follow-ups read the admin's words once per tick (getBotTexts)", async () => {
  const HOUR = 3600 * 1000;
  const clock = createClock(Date.parse("2026-12-23T06:30:00.000Z")); // 12:00 IST
  const store = createMemoryLeadStore({ now: clock });
  const prisma = {
    whatsAppLead: {
      findMany: async ({ where }) => [...store._leads.values()].filter((l) => l.nextFollowUpAt && new Date(l.nextFollowUpAt) <= where.nextFollowUpAt?.lte && !where.stage?.notIn?.includes(l.stage)).map((l) => structuredClone(l)),
      updateMany: async ({ where, data }) => {
        const lead = store._leads.get(where.id);
        if (!lead) return { count: 0 };
        Object.assign(lead, structuredClone(data));
        return { count: 1 };
      },
    },
  };
  const sent = [];
  let reads = 0;
  const scheduler = createSalesScheduler({
    prisma,
    leadStore: store,
    settings: null,
    sendToLead: async (lead, messages, options) => (sent.push({ messages, options }), { sent: true, via: "session" }),
    now: clock,
    random: () => 0.5,
    logger: { error() {}, warn() {} },
    getBotTexts: async (lang) => ((reads += 1), createTexts({ "sales.followup_1": "Hello again! Your {service} plan is waiting." }, lang)),
  });
  const lead = await store.ensure("919800001111", { displayName: "Priya" });
  await store.update(lead.id, {
    language: "en",
    stage: "options",
    brief: { services: ["website"], business: "restaurant" },
    lastInboundAt: new Date(clock() - 60 * 1000),
    followUpStage: "options",
    followUpCount: 0,
    nextFollowUpAt: new Date(clock() - 1),
  });
  clock.advance?.(HOUR);
  await scheduler.tick();
  assert.ok(reads >= 1);
  const first = sent[0]?.messages?.[0];
  assert.ok(first, "a follow-up was sent");
  assert.match(bodyOf({ message: first }), /^Hello again! Your website plan is waiting\./);
});

// ------------------------------------------------------------------ Control 4 / Bug 1: what each plan includes

test("includes: the row's own lists first (each list on its own), else the code lists; bakery; Recommended = Basic + more", () => {
  const web = row("web_business");
  const own = buildPlanOptions({ row: { ...web, includes: { basic: ["5 pages", "a contact form"], recommended: ["8 pages", "a contact form", "a blog"] } }, business: "restaurant" });
  assert.deepEqual(own.basic.includes, ["5 pages", "a contact form"]);
  assert.deepEqual(own.recommended.includes, ["8 pages", "a contact form", "a blog"], "Recommended is its own list");
  const basicOnly = buildPlanOptions({ row: { ...web, includes: { basic: ["5 pages", "a contact form", "WhatsApp chat"] } }, business: "restaurant" });
  assert.deepEqual(basicOnly.recommended.includes.slice(0, 3), ["5 pages", "a contact form", "WhatsApp chat"], "no Recommended list: Basic plus the extras");
  assert.ok(basicOnly.recommended.includes.length > 3);

  const bakery = defaultIncludes({ row: web, business: "bakery", text: "I run a bakery" });
  assert.deepEqual(bakery.basic, ["product gallery", "WhatsApp order button", "contact page"]);
  assert.deepEqual(bakery.recommended, ["product gallery", "WhatsApp order button", "contact page", "online orders", "Google Maps"]);
  const restaurant = buildPlanOptions({ row: web, business: "restaurant" });
  assert.deepEqual(restaurant.basic.includes, ["menu", "WhatsApp orders", "Google Maps"]);
  assert.ok(restaurant.basic.includes.every((item) => restaurant.recommended.includes.includes(item)));
  assert.equal(formatIncludes({ basic: ["a", "b"], recommended: ["a", "b", "c"] }).recommended, "all that + c");
  assert.equal(formatIncludes({ basic: ["a", "b"], recommended: ["a", "x", "c"] }).recommended, "a, x, c", "a changed Basic part: the full list");
});

test("includes for ads: the platform the client named is honoured; Recommended never offers the other one", () => {
  const ads = row("ads_mgmt");
  const meta = buildPlanOptions({ row: ads, text: "only meta ads please" });
  const all = [...meta.basic.includes, ...meta.recommended.includes].join(" | ");
  assert.match(all, /Meta/);
  assert.doesNotMatch(all, /Google/);
  const google = defaultIncludes({ row: ads, text: "Google ads only for my shop" });
  assert.doesNotMatch([...google.basic, ...google.recommended].join(" | "), /Meta|Facebook|Instagram/);
  const any = defaultIncludes({ row: ads, text: "I want more customers" });
  assert.equal(any.recommended.filter((item) => /both Google and Meta/.test(item)).length, 1, "both platforms said once");
  assert.ok(!any.recommended.some((item) => /one platform/.test(item)), "never 'one platform' next to 'both'");
});

test("tailorPlanOptions: one ask; a good reply is used; a bad, slow or failing one falls back (client's named features first); never throws", async () => {
  const options = buildPlanOptions({ row: row("web_business"), business: "restaurant" });
  const prompts = [];
  const good = await tailorPlanOptions({
    options,
    row: row("web_business"),
    text: "cafe with table booking",
    ask: async (prompt) => (prompts.push(prompt), JSON.stringify({ basic: ["menu", "table booking", "Google Maps"], recommended: "all that + WhatsApp orders, online orders" })),
  });
  assert.equal(prompts.length, 1);
  assert.deepEqual(good.basic.includes, ["menu", "table booking", "Google Maps"]);
  assert.deepEqual(good.recommended.includes, ["menu", "table booking", "Google Maps", "WhatsApp orders", "online orders"]);
  assert.equal(good.basic.amount, options.basic.amount, "prices never change");

  for (const reply of ["not json", JSON.stringify({ basic: ["menu - full", "maps"], recommended: ["x"] }), JSON.stringify({ basic: ["50% off menu"], recommended: ["menu"] }), JSON.stringify({ basic: ["rocket launcher"], recommended: ["rocket launcher", "moon base"] })]) {
    const out = await tailorPlanOptions({ options, row: row("web_business"), text: "I need table booking", ask: async () => reply });
    assert.equal(out.basic.includes[0], "table booking", `fallback for ${reply.slice(0, 30)}: the named feature first`);
    assert.ok(out.basic.includes.every((item) => !DASH_RE.test(item) && !/\d/.test(item)));
  }
  const slow = await tailorPlanOptions({ options, row: row("web_business"), ask: () => new Promise(() => {}), timeoutMs: 20 });
  assert.deepEqual(slow.basic.includes, options.basic.includes);
  const broken = await tailorPlanOptions({ options, ask: async () => { throw new Error("model down"); } });
  assert.deepEqual(broken.recommended.includes, options.recommended.includes);
  assert.equal(await tailorPlanOptions({ options: null }), null);

  const meta = await tailorIncludes({
    base: defaultIncludes({ row: row("ads_mgmt"), text: "meta ads" }),
    key: "ads",
    text: "meta ads",
    ask: async () => JSON.stringify({ basic: ["ads on Meta (Facebook and Instagram)", "setup and management"], recommended: ["ads on Google"] }),
  });
  assert.equal(meta.by, "fallback", "the other platform is refused");
});

// ------------------------------------------------------------------ Control 5: ad spend

test("ad spend: on by default for ads rows (the admin can turn it off or on); said once; GST only on the fee", () => {
  const ads = row("ads_mgmt");
  assert.equal(adSpendNoteOf(ads), true);
  assert.equal(adSpendNoteOf({ ...ads, adSpendNote: false }), false);
  assert.equal(adSpendNoteOf(row("web_business")), false);
  assert.equal(adSpendNoteOf({ ...row("social_monthly"), adSpendNote: true }), true);
  assert.equal(stripAdSpendNote("Meta or Google ads management (ad spend extra)"), "Meta or Google ads management");
  assert.equal(stripAdSpendNote("Ads management, ad spend extra"), "Ads management");
  assert.equal(stripAdSpendNote("Business website, 5 to 8 pages"), "Business website, 5 to 8 pages");

  const options = buildPlanOptions({ row: ads });
  assert.equal(options.adSpendNote, true);
  assert.equal(options.scenario, "Meta or Google ads management", "the note is said once, by the ad spend line");
  assert.equal(buildPlanOptions({ row: { ...ads, adSpendNote: false } }).scenario, ads.scenario, "off: the admin's scenario as written");

  // GST is on Catalance's fee only: the ad spend is never part of the price.
  const fee = options.recommended.amount;
  const parts = installments(fee);
  assert.equal(parts.reduce((sum, part) => sum + part.base, 0), fee);
  for (const part of parts) assert.equal(part.gst, Math.round(part.base * 0.18));
  const { markdown } = buildProposal({
    brief: { services: ["ads"], business: "restaurant", businessName: "Brew Point" },
    options: { ...options, service: "ads", basic: { price: options.basic.amount }, recommended: { price: fee }, gstRate: 0.18 },
    chosenOption: "recommended",
    amount: fee,
    clientName: "Priya",
    installments,
  });
  assert.match(markdown, new RegExp(`Plus 18% GST \\(₹${Math.round(fee * 0.18).toLocaleString("en-IN")}\\)`));
  assert.equal(markdown.match(/Ad spend is paid by you directly to Meta or Google\./g)?.length, 1);
  assert.doesNotMatch(markdown, /ad spend extra/i);

  const prepayment = { projectId: "proj_1", clientPrice: fee, baseAmount: parts[0].base, gstAmount: parts[0].gst, totalAmount: parts[0].total, razorpayPaymentId: "pay_1", paidAt: new Date("2026-12-23T10:00:00Z") };
  const mail = buildReceiptEmail({ prepayment, project: { title: "Ads for Brew Point" }, company: {}, adSpendNote: true });
  assert.ok(mail.text.includes("Ad spend is paid by you directly to Meta or Google."));
  assert.ok(mail.html.includes("Ad spend is paid by you directly to Meta or Google."));
  assert.ok(!buildReceiptEmail({ prepayment, project: { title: "Site" }, company: {} }).text.includes("Ad spend"));
});

test("ad spend in the Sales Bot chat: the proposal message carries the line for an ads plan", async () => {
  const s = setupSales();
  await startSales(s);
  let out = [];
  for (const [text, id] of [["Ads", "ws_svc:ads"], ["Restaurant / Cafe", "ws_biz:restaurant"], ["Take orders", "ws_ans:goal:1"], ["Yes, add these", "ws_ans:must_haves:0"], ["Style 2", "ws_style:2"]]) {
    ({ out } = await s.say(text, id));
  }
  const lead = await s.lead();
  assert.equal(lead.options.rowId, "ads_mgmt");
  assert.equal(lead.options.adSpendNote, true, "stored with the options (default on for ads)");
  ({ out } = await s.say("Recommended", "ws_opt:recommended"));
  const pay = out.find((entry) => ctaUrl(entry));
  assert.ok(pay, "the pay link was sent");
  assert.match(bodyOf(pay), /Ad spend is paid by you directly to Meta or Google\./);
  const created = s.platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.equal(created.markdown.match(/Ad spend is paid by you directly to Meta or Google\./g)?.length, 1, "on the proposal page once");
});

// ------------------------------------------------------------------ Controls 4, 5, 11 in the settings

test("settings: row includes lists (≤ 5 short items, no dashes or emojis), adSpendNote, sample links (https, ≤ 3 per service)", () => {
  const rows = DEFAULT_PRICE_ROWS.map((r) => ({ ...r }));
  rows[0] = { ...rows[0], includes: { basic: "5 pages\n\na contact form\n", recommended: ["8 pages", "a blog"] }, adSpendNote: false };
  const ok = validateSetting("price_table", { gstRate: 0.18, rows });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.deepEqual(ok.value.rows[0].includes, { basic: ["5 pages", "a contact form"], recommended: ["8 pages", "a blog"] });
  assert.equal(ok.value.rows[0].adSpendNote, false);
  for (const [includes, pattern] of [
    [{ basic: ["menu – full"] }, /dash/],
    [{ basic: ["menu 🍕"] }, /emoji/],
    [{ basic: ["a", "b", "c", "d", "e", "f"] }, /at most 5/],
  ]) {
    rows[0] = { ...rows[0], includes };
    const bad = validateSetting("price_table", { gstRate: 0.18, rows });
    assert.equal(bad.ok, false);
    assert.match(JSON.stringify(bad.errors), pattern);
  }

  const links = validateSetting("links", { reviewsUrl: "", expertSignupPath: "/signup", samples: { website: [{ title: "Cafe site", url: "https://cafe.example" }], app: [] } });
  assert.equal(links.ok, true, JSON.stringify(links.errors));
  assert.deepEqual(links.value.samples, { website: [{ title: "Cafe site", url: "https://cafe.example" }] }, "empty lists dropped");
  const http = validateSetting("links", { samples: { website: [{ title: "Cafe", url: "http://cafe.example" }] } });
  assert.equal(http.ok, false);
  const four = validateSetting("links", { samples: { website: Array.from({ length: 4 }, (_, i) => ({ title: `S${i}`, url: `https://s${i}.example` })) } });
  assert.equal(four.ok, false);
  const unknown = validateSetting("links", { samples: { rockets: [{ title: "x", url: "https://x.example" }] } });
  assert.equal(unknown.ok, false);
});

// ------------------------------------------------------------------ Control 12: company details

test("company: the setting is the only source (receipt, trust answers, Razorpay name, reply-to, website invoice endpoint)", async () => {
  const prepayment = { projectId: "proj_1", clientPrice: 18000, baseAmount: 3600, gstAmount: 648, totalAmount: 4248, razorpayPaymentId: "pay_ABC", paidAt: new Date("2026-12-23T10:00:00Z") };
  const none = buildReceiptEmail({ prepayment, project: { title: "Website" }, company: {} });
  assert.doesNotMatch(`${none.text}${none.html}`, /Catalance Technologies|GSTIN|Okhla/);

  assert.equal(getAnswer("fixed.who", "en"), "Catalance is a registered company.", "no address: no place named");
  assert.equal(getAnswer("fixed.who", "en", { address: "Plot 4, Sector 62, Noida" }), "Catalance is a registered company with its office in Plot 4, Sector 62, Noida.");
  assert.match(getAnswer("trust.location", "hi", { address: "नोएडा" }), /नोएडा/);
  assert.doesNotMatch(getAnswer("trust.location", "en"), /Okhla|Delhi/);

  const now = createClock();
  const project = { id: "cmprojectabcdefghijklmnop123456", title: "Website for Brew Point", status: "DRAFT", spent: 0, ownerId: "user_1", paymentPlanVersion: "v3", budget: 18000, proposals: [] };
  const prisma = createFakePrisma({ now, projects: [project], users: [{ id: "user_1", email: "phone-919876543210@phone.catalance.local", fullName: "Priya Sharma" }] });
  const razorpay = createFakeRazorpay({ now });
  const leadStore = createMemoryLeadStore({ now });
  const emails = [];
  const service = createPrepaymentService({
    prisma,
    razorpay,
    settings: createFakeSettings({ company: { legalName: "Brightway Digital Pvt Ltd", gstin: "07ABCDE1234F1Z5", address: "Noida", invoiceFromEmail: "billing@brightway.example" } }),
    leadStore,
    now,
    logger: silentLogger,
    callbackUrl: "https://catalance.in/api/whatsapp-agent/sales/pay/callback",
    frontendUrl: "https://catalance.in",
    sendEmail: async (mail) => (emails.push(mail), true),
    getBotTexts: async (lang) => createTexts({ "sales.receipt_keep": "Please keep this email safe." }, lang),
  });
  const lead = await leadStore.ensure("919876543210", { userId: "user_1", projectId: project.id, displayName: "Priya", language: "en" });
  const { prepayment: created } = await service.createLink({ lead, user: { id: "user_1", fullName: "Priya Sharma", phone: "919876543210" }, project, clientPrice: 18000 });
  assert.match(razorpay.calls.create[0].description, /^Brightway Digital Pvt Ltd: 20% to start /);
  razorpay.pay(created.paymentLinkId, { paymentId: "pay_1", email: "priya@example.com" });
  await service.confirmFromCallback(callbackQuery({ prepayment: created, paymentId: "pay_1" }));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].replyTo, "billing@brightway.example");
  assert.match(emails[0].text, /Brightway Digital Pvt Ltd/);
  assert.match(emails[0].text, /Please keep this email safe\./, "the receipt's words come from Bot Control (outside a turn)");

  assert.deepEqual(publicCompany({ legalName: " Brightway  Pvt Ltd ", gstin: "07abcde1234f1z5", address: "Noida", invoiceFromEmail: "x@y.z", bank: "secret" }), {
    legalName: "Brightway Pvt Ltd",
    gstin: "07ABCDE1234F1Z5",
    address: "Noida",
  });
  const seen = [];
  const router = createSalesPaymentsRouter({
    getService: async () => ({}),
    getCompany: async () => ({ legalName: "Brightway Digital Pvt Ltd", gstin: "07ABCDE1234F1Z5", address: "Noida", invoiceFromEmail: "billing@brightway.example" }),
    requireAuth: (req, _res, next) => (seen.push("auth"), next()),
    logger: silentLogger,
  });
  const res = await callRoute(router, "/company");
  assert.deepEqual(seen, ["auth"], "signed-in users only");
  assert.deepEqual(res.body, { data: { legalName: "Brightway Digital Pvt Ltd", gstin: "07ABCDE1234F1Z5", address: "Noida" } });
  const failing = createSalesPaymentsRouter({ getCompany: async () => { throw new Error("db down"); }, requireAuth: (_req, _res, next) => next(), logger: silentLogger });
  assert.deepEqual((await callRoute(failing, "/company")).body, { data: { legalName: "", gstin: "", address: "" } }, "brand only on the invoice");
});

const callRoute = (router, url) =>
  new Promise((resolve, reject) => {
    const res = { statusCode: 200, headers: {}, body: null };
    res.status = (code) => ((res.statusCode = code), res);
    res.set = (key, value) => ((res.headers[key.toLowerCase()] = value), res);
    res.json = (body) => ((res.body = body), resolve(res), res);
    router({ method: "GET", url, originalUrl: url, query: {}, headers: {}, get: () => undefined }, res, (error) => (error ? reject(error) : resolve(res)));
  });

// ------------------------------------------------------------------ dashes and emojis

test("no dashes or emojis: proposal title, summary, template params", () => {
  assert.equal(buildProposalTitle({ brief: { businessName: "Brew Point" }, serviceTitle: "Website Development" }), "Website Development for Brew Point");
  // round 6 (R5): no business name → the business type and the service.
  assert.equal(buildProposalTitle({ brief: { business: "restaurant" }, serviceTitle: "Website Development" }), "Restaurant: Website Development");
  assert.doesNotMatch(salesBuiltIn("sales.summary", "en"), DASH_RE);
  assert.doesNotMatch(getAnswer("payment_plan", "hinglish"), /\d-\d/);
  assert.equal(toClientText("Payment received ✅ – Sweet Crumbs"), "Payment received: Sweet Crumbs");
  const source = fs.readFileSync(new URL("../../../../lib/whatsapp.js", import.meta.url), "utf8");
  assert.match(source, /text: plain\(title, "Update"\)/, "the template title is cleaned");
  assert.match(source, /const messageText = plain\(message, "New update available"\)/, "the template message is cleaned");
  assert.ok(planText({ language: "en" }) === getAnswer("payment_plan", "en"));
  assert.equal(planText({ t: createTexts({ "proposal.plan": "Pay 20% now." }, "en") }), "Pay 20% now.");
  assert.equal(planText({ t: () => "" , language: "hi" }), getAnswer("payment_plan", "hi"));
});
