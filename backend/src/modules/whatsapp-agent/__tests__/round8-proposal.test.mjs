// Round 8 (B3): the WhatsApp quote and proposal, from the senior's "Catalance launch: final fix list" (2 Jan 2027).
//   3.3 A saree store with 200 products is an online store (store_basic, ₹15,000 to ₹40,000), not a custom
//       store: only custom features (food ordering, a custom checkout, several vendors...) move it to custom.
//   3.4 "What's included": no raw answers, no contradictions ("20 to 50 products" next to "200 products"), no
//       near-duplicates ("Contact / Lead Forms" next to "enquiry form"). Round 6 rules still hold.
//   3.5 The price card and the proposal use the clean title ("Web Development for Smile Studio Dental"),
//       never the client's raw answers.
// Fakes only: no database, network or AI. Phone numbers and names are made up.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/round8-proposal.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE, priceFor, rowFor } from "../pricing-answers.js";
import { linkPriceTable } from "../price-links.js";
import { beyondRow, CUSTOM_STORE_RE, pickRow, ruleRowOf } from "../sales/pricing.js";
import { shortSummaryLines, summaryFeatures } from "../summary.js";
import { singleIncludes } from "../quote.js";
import { cleanBusinessName, proposalTitle } from "../proposal-title.js";
import { cleanFeatureText, conceptsOf, countOf, sameCountNoun, sameMeaning, tidyFeatures } from "../included-items.js";
import { createTexts } from "../brain/messages.js";
import { validateContent } from "../brain/content.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919000000081";
const T0 = Date.UTC(2027, 0, 2, 6, 0);
const CLIENT = { id: "c81", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
const SERVICES = [{ id: "website_uiux", name: "Web Development" }];
const CLINIC_FLOWS = {
  website_uiux: {
    id: "website_uiux",
    name: "Web Development",
    questions: [
      { slug: "business_name", text: "What is your business name?", type: "input", required: true },
      // Typed in the client's own words (the senior's case): the raw answer is kept as it was written.
      { slug: "features", text: "Which features do you need?", type: "input", required: false },
    ],
  },
};
const STORE_FLOWS = {
  website_uiux: {
    id: "website_uiux",
    name: "Web Development",
    questions: [
      { slug: "product_count", text: "How many products will you sell?", type: "single_option", options: ["Less than 20", "20 to 50", "More than 50"], required: true },
      { slug: "features", text: "Which features do you need?", type: "multi_option", options: ["Contact / Lead Forms", "Online payments", "Blog"], required: false },
    ],
  },
};
const RAW_RE = /it is a clinic|\bI want\b|Website Development: Contact/i;

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const priceCard = (out) => out.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:")));
const includedOf = (card) => card.split("What's included:\n")[1].split("\n\n")[0].split("\n").map((line) => line.replace(/^• /, ""));

const setup = ({ flows = {}, table = DEFAULT_PRICE_TABLE, llm = null, aiQuestions = false } = {}) => {
  const live = aiQuestions ? validateContent({ settings: { questions: { mode: "ai" } } }).value : null;
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const box = { user: { ...CLIENT }, projects: new Map(), calls: [] };
  const platform = {
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.seed || "x"}\n\n**Project Name:** ${draft.seed || "x"}\n\n## Overview\n${draft.description || ""}` }),
    createProjectFromDraft: async ({ user: owner, draft, markdown, status }) => {
      box.calls.push(["create", { draft: { ...draft }, markdown, status }]);
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId }) => ({ id: projectId }),
    setProjectBudget: async ({ projectId, amount }) => ({ id: projectId, budget: amount }),
    matchFreelancers: async () => [],
  };
  const salesFlow = {
    handle: async (turn) => {
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async () => true,
    talkToHuman: async () => true,
  };
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => live },
    getPriceTable: async () => table,
    salesFlow,
    isSalesFlowEnabled: () => true,
    recordFunnelStep: async () => {},
  });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    return sender.outbox.slice(before);
  };
  const created = () => box.calls.find((call) => call[0] === "create")?.[1] || null;
  return { say, store, created };
};

/** Answers whatever the bot asks next with `answers` (in order), then taps the usual time until the price card comes. */
const toPriceCard = async (run, answers) => {
  let out = [];
  for (const answer of [...answers, ["", "wa_tl:t2"], ["", "wa_tl:t2"], ["", "wa_tl:t2"]]) {
    out = Array.isArray(answer) ? await run.say(answer[0], answer[1]) : await run.say(answer);
    if (priceCard(out)) return out;
  }
  return out;
};

// ------------------------------------------------------------------ 3.3 the price row (pure)
test("3.3 price row: a saree store with 200 products is an online store (store_basic), never custom for the count alone", () => {
  const T = DEFAULT_PRICE_TABLE;
  assert.equal(pickRow(T, { text: "I want an online store for my saree shop with 200 products" }).id, "store_basic");
  assert.equal(pickRow(T, { service: "store", brief: { topics: { product_count: { a: "More than 50" } } }, text: "saree store, around 200 products" }).id, "store_basic");
  assert.equal(pickRow(T, { service: "store", text: "online store with 5000 products and cash on delivery" }).id, "store_basic");
  assert.equal(pickRow(T, { text: "shopify store for my boutique" }).id, "store_basic");
  const row = priceFor(T, { serviceId: "website_uiux", text: "online store for sarees, 200 products" });
  assert.equal(row.row.id, "store_basic");
  assert.deepEqual(row.range, { low: 15000, high: 40000, openEnded: false, unit: "one_time" }, "₹15,000 to ₹40,000");
});

test("3.3 price row: custom features still pick the custom store (food ordering, custom checkout or cart, several vendors, marketplace)", () => {
  const T = DEFAULT_PRICE_TABLE;
  assert.equal(pickRow(T, { text: "food ordering website for my restaurant" }).id, "store_custom");
  assert.equal(pickRow(T, { text: "an online store with a custom checkout" }).id, "store_custom");
  assert.equal(pickRow(T, { text: "online store with a custom cart" }).id, "store_custom");
  assert.equal(pickRow(T, { service: "store", text: "a multi-vendor marketplace where sellers can sign up" }).id, "store_custom");
  assert.equal(pickRow(T, { service: "store", text: "an online shop like Amazon for many sellers" }).id, "store_custom");
  for (const words of ["custom store", "food ordering", "multi vendor", "multiple sellers", "vendors can register", "marketplace", "like zomato"]) {
    assert.ok(CUSTOM_STORE_RE.test(words), words);
  }
  for (const words of ["200 products", "more than 50 products", "5000 items", "online store", "shopify"]) assert.ok(!CUSTOM_STORE_RE.test(words), words);
});

test("3.3 price row: words clients use and the service links still work (linked table)", () => {
  const services = [{ id: "svc_web", slug: "website_uiux", name: "Website Development", active: true }];
  const linked = linkPriceTable(DEFAULT_PRICE_TABLE, services);
  assert.equal(rowFor(linked, { serviceId: "website_uiux", text: "An online store for my saree shop, 200 products" }).id, "store_basic");
  assert.equal(rowFor(linked, { serviceId: "website_uiux", text: "A food ordering website for my cafe" }).id, "store_custom");
  assert.equal(rowFor(linked, { serviceId: "website_uiux", text: "A site for my cafe" }).id, "web_business");
  assert.equal(rowFor(DEFAULT_PRICE_TABLE, { serviceId: "website_uiux", text: "An online store with Shopify" }).id, "store_basic");
});

// ------------------------------------------------------------------ 3.4 what's included (pure)
test("3.4 a raw answer gives only its features; a plain item stays as the client gave it", () => {
  assert.deepEqual(cleanFeatureText("Contact / Lead Forms, it is a clinic. I want online appointment booking"), ["Contact / Lead Forms", "Online appointment booking"]);
  assert.deepEqual(cleanFeatureText("it is a clinic. I want online appointment booking"), ["Online appointment booking"]);
  assert.deepEqual(cleanFeatureText("We need WhatsApp chat button please"), ["WhatsApp chat button"]);
  assert.deepEqual(cleanFeatureText("mujhe payment gateway chahiye"), ["Payment gateway"]);
  assert.deepEqual(cleanFeatureText("I have 200 products"), ["200 products"], "the count is the detail");
  assert.deepEqual(cleanFeatureText("we are a salon"), [], "about the business, not a feature");
  for (const plain of ["8 posts", "3D Walkthrough", "Meta (Facebook, Instagram)", "property listings", "Dr. Batra's booking page", "budget ₹5,000, menu"]) {
    assert.deepEqual(cleanFeatureText(plain), [plain], plain);
  }
});

test("3.4 same meaning and counts: 'Contact / Lead Forms' = 'enquiry form'; '200 products' and '20 to 50 products' count the same thing", () => {
  assert.deepEqual(conceptsOf("Contact / Lead Forms"), ["contact_form"]);
  assert.ok(sameMeaning("Contact / Lead Forms", "enquiry form"));
  assert.ok(sameMeaning("Online appointment booking", "booking system"));
  assert.ok(!sameMeaning("WhatsApp chat", "WhatsApp bot"), "a chat button is not a bot");
  assert.ok(!sameMeaning("Instagram", "Meta (Facebook, Instagram)"));
  assert.deepEqual(countOf("20 to 50 products"), { noun: "product", exact: false });
  assert.deepEqual(countOf("200 products"), { noun: "product", exact: true });
  assert.deepEqual(countOf("up to 5 pages"), { noun: "page", exact: false });
  assert.deepEqual(countOf("6 pages"), { noun: "page", exact: true });
  assert.equal(countOf("Online payments"), null);
  assert.ok(sameCountNoun("200 products", "20 to 50 products"));
  assert.ok(!sameCountNoun("8 posts", "4 reels"));
  assert.deepEqual(tidyFeatures(["20 to 50 products", "Contact / Lead Forms", "200 products", "enquiry form", "contact / lead forms"]), ["200 products", "Contact / Lead Forms"]);
});

test("3.4 what's included: the client's number replaces the row's range; no near-duplicates; round 6 rules hold", () => {
  assert.deepEqual(singleIncludes({ base: ["20 to 50 products", "Contact / Lead Forms", "payment gateway"], features: ["200 products", "enquiry form"], max: 8 }), ["200 products", "enquiry form", "payment gateway"]);
  assert.deepEqual(singleIncludes({ base: [], features: ["20 to 50 products", "200 products", "Blog"], max: 8 }), ["200 products", "Blog"], "their exact number replaces the range in place");
  assert.deepEqual(
    singleIncludes({ base: ["up to 5 pages", "contact form"], features: ["Contact / Lead Forms, it is a clinic. I want online appointment booking"], max: 8 }),
    ["Contact / Lead Forms", "Online appointment booking", "up to 5 pages"],
  );
  // Round 6: named details stay, nothing invented, "Meta (Facebook, Instagram)" is one item.
  assert.deepEqual(singleIncludes({ base: ["12 posts a month", "reels", "captions"], features: ["Instagram", "Meta (Facebook, Instagram)", "8 posts"], max: 4 }), ["Instagram", "Meta (Facebook, Instagram)", "8 posts", "reels"]);
});

test("3.4 the client's features: cleaned, said once, no contradiction", () => {
  assert.deepEqual(
    summaryFeatures({ seed: "Website for my clinic", flow: { answers: { features: { q: "Which features do you need?", a: "Contact / Lead Forms, it is a clinic. I want online appointment booking", multi: true } } } }),
    ["Contact / Lead Forms", "Online appointment booking"],
  );
  assert.deepEqual(summaryFeatures({ seed: "I want an online store for my saree shop with 200 products", flow: { answers: { product_count: { q: "How many products will you sell?", a: "20 to 50" } } } }), ["200 products"]);
  assert.deepEqual(summaryFeatures({ seed: "online store, 200 products", features: ["Contact / Lead Forms", "enquiry form"] }), ["Contact / Lead Forms", "200 products"]);
});

// ------------------------------------------------------------------ 3.5 the title (pure)
test("3.5 title: only the business name from an answer; the price card's first line is the title", () => {
  assert.equal(cleanBusinessName("Smile Studio Dental, it is a clinic in Pune"), "Smile Studio Dental");
  assert.equal(cleanBusinessName("My clinic is called Smile Studio Dental"), "Smile Studio Dental");
  assert.equal(cleanBusinessName("Smile Studio Dental - dental clinic"), "Smile Studio Dental");
  assert.equal(cleanBusinessName("Dr. Batra Dental Care"), "Dr. Batra Dental Care");
  assert.equal(cleanBusinessName("it is a clinic"), null);
  assert.equal(cleanBusinessName("a dental clinic"), null);
  assert.equal(cleanBusinessName("not decided yet"), null);
  assert.equal(proposalTitle({ businessName: "Smile Studio Dental, it is a clinic in Pune", service: "Website Development" }), "Website Development for Smile Studio Dental");
  assert.equal(proposalTitle({ businessName: "it is a clinic", businessType: "Clinic", service: "Website Development" }), "Clinic: Website Development");

  const draft = { serviceName: "Website Development", features: ["Contact / Lead Forms, it is a clinic. I want online appointment booking"] };
  const lines = shortSummaryLines({ state: draft, service: "Website Development", row: { time: "2 to 3 weeks" }, language: "en", onlyRowTime: true, title: "Website Development for Smile Studio Dental" });
  assert.deepEqual(lines, ["*Website Development for Smile Studio Dental*", "Timeline: 2 to 3 weeks"]);
  const hinglish = shortSummaryLines({ state: draft, row: { time: "2 to 3 weeks" }, language: "hinglish", t: createTexts({}, "hinglish"), onlyRowTime: true, title: "Website Development for Smile Studio Dental" });
  assert.equal(hinglish[0], "*Website Development for Smile Studio Dental*");
  // The team's own words (Messages → summary.title).
  assert.equal(shortSummaryLines({ state: draft, language: "en", t: createTexts({ "summary.title": "Project: {title}" }, "en"), title: "Website for X" })[0], "Project: Website for X");
  // Without a title (other callers): as before.
  assert.match(shortSummaryLines({ state: { serviceName: "SEO", features: ["Local SEO"] }, language: "en" })[0], /SEO/);
});

// ------------------------------------------------------------------ the chats (Bot Control engine)
test("chat 3.5 + 3.4: a clinic's raw answers → the card and the proposal use 'Web Development for Smile Studio Dental'; the list is clean", async () => {
  const run = setup({ flows: CLINIC_FLOWS });
  const out = await toPriceCard(run, [
    "I need a website for my dental clinic",
    "Smile Studio Dental, it is a clinic in Pune",
    "Contact / Lead Forms, it is a clinic. I want online appointment booking",
  ]);
  const cardEntry = priceCard(out);
  assert.ok(cardEntry, "the price card came");
  const card = bodyOf(cardEntry);
  assert.equal(card.split("\n")[0], "*Web Development for Smile Studio Dental*", "the card's first line is the clean title");
  assert.doesNotMatch(card, RAW_RE, "no raw answer in the card");
  const included = includedOf(card);
  assert.ok(included.includes("Contact / Lead Forms"), included.join(" | "));
  assert.ok(included.includes("Online appointment booking"), included.join(" | "));
  assert.equal(included.filter((item) => sameMeaning(item, "contact form")).length, 1, "the contact form once");
  const { draft } = await run.store.load(PHONE);
  assert.equal(draft.quote.title, "Web Development for Smile Studio Dental", "kept for the follow-ups (3.9)");

  await run.say("", buttonIds(cardEntry).find((id) => id.startsWith("wa_accept:")));
  const saved = run.created();
  assert.equal(saved.draft.title, "Web Development for Smile Studio Dental");
  assert.match(saved.markdown, /^# Web Development for Smile Studio Dental$/m);
  assert.doesNotMatch(saved.markdown.split("\n")[0], RAW_RE);
});

test("chat 3.3 + 3.4: a saree store with 200 products → the online store row; '200 products' replaces '20 to 50 products'", async () => {
  const run = setup({ flows: STORE_FLOWS });
  const out = await toPriceCard(run, ["I want an online store for my saree shop with 200 products", "20 to 50", "Online payments"]);
  const cardEntry = priceCard(out);
  assert.ok(cardEntry, "the price card came");
  const { draft } = await run.store.load(PHONE);
  assert.equal(draft.quote.rowId, "store_basic");
  assert.ok(draft.quote.amount >= 15000 && draft.quote.amount <= 40000, `₹15,000 to ₹40,000 (got ${draft.quote.amount})`);
  const card = bodyOf(cardEntry);
  const included = includedOf(card);
  assert.ok(included.includes("200 products"), included.join(" | "));
  assert.ok(!included.some((item) => /20 to 50/.test(item)), "never the range next to the client's number");
  assert.doesNotMatch(card, /1 lakh|₹40,000 to|Custom store/i);
});

// ------------------------------------------------------------------ a smaller scope agreed later (with B2's agreedScopeRow)
test("smaller row: a feature only a bigger website or store row covers is not on a smaller row's list", () => {
  const T = DEFAULT_PRICE_TABLE;
  const row = (id) => T.rows.find((entry) => entry.id === id);
  assert.equal(ruleRowOf(T, "online store").id, "store_basic");
  assert.equal(ruleRowOf(T, "200 products").id, "store_basic");
  assert.equal(ruleRowOf(T, "cart").id, "store_basic");
  assert.equal(ruleRowOf(T, "food ordering").id, "store_custom");
  assert.equal(ruleRowOf(T, "3D Walkthrough").id, "web_premium");
  assert.equal(ruleRowOf(T, "Member login").id, "web_portal");
  assert.equal(ruleRowOf(T, "Blog"), null, "no rule: any row covers it");
  assert.equal(ruleRowOf(T, "Online payments"), null);
  for (const feature of ["online store", "200 products", "cart", "order tracking", "6 pages", "3D Walkthrough"]) assert.equal(beyondRow(T, row("web_landing"), feature), true, feature);
  for (const feature of ["Blog", "Contact / Lead Forms", "1 page", "Online payments", "WhatsApp chat button"]) assert.equal(beyondRow(T, row("web_landing"), feature), false, feature);
  assert.equal(beyondRow(T, row("store_basic"), "200 products"), false, "the store row covers its products");
  assert.equal(beyondRow(T, row("web_portal"), "3D animations"), false, "a costlier row covers a cheaper row's feature");
});

test("chat: 'ok forget the store, just a one page site' → the card lists what the 1 page site covers, not the store's parts", async () => {
  const steps = [
    { answers: {}, reply: "Great! How many products will you sell?", done: false },
    { answers: {}, reply: "When do you need it?", asking: "__timeline", done: false },
    { answers: { __timeline: "2 weeks" }, reply: "Thanks!", done: true },
  ];
  const calls = [];
  const llm = {
    complete: async (args) => {
      const system = args.messages?.[0]?.content || "";
      if (/fill in a questionnaire/.test(system)) return { content: JSON.stringify({ answers: {} }) };
      if (/Write the two short/.test(system)) return { content: "{}" };
      if (!args.responseFormat) return { content: "Sure." };
      calls.push(args);
      return { content: JSON.stringify(steps[calls.length - 1] || { answers: {}, reply: "Thanks!", done: true }) };
    },
  };
  const run = setup({ llm, aiQuestions: true });
  await run.say("I want an online store for my clothes brand with 200 products, a cart and order tracking, plus a blog");
  await run.say("ok forget the store, just a one page site for 5000");
  const out = await run.say("2 weeks");
  const cardEntry = priceCard(out);
  assert.ok(cardEntry, "the price card came");
  const card = bodyOf(cardEntry);
  assert.match(card, /\*Landing page or 1 page site\*/, "B2's agreed row");
  const included = card.includes("What's included:") ? includedOf(card) : [];
  assert.ok(!included.some((item) => /online store|200 products|\bcart\b|order tracking/i.test(item)), included.join(" | "));
  assert.doesNotMatch(card, /online store|200 products|order tracking/i, "nowhere on the card");
});
