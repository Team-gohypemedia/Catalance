// Round 6 (R5): the WhatsApp proposal's content, from the senior's live review of 31 Dec 2026.
//   1. "What's included" = the chosen price row's own list + what the client named; nothing invented
//      (no "enquiry form" or "location maps" for a real estate website, no padding).
//   2. Every detail the client named is in it ("8 posts", "6 pages", "Hindi").
//   3. The title is the business name, else the business type and the service; never the first message.
//   4. One time in one message: the chosen price row's.
//   5. "3D Walkthrough" keeps its 3; "Meta (Facebook, Instagram)" stays one item.
//   6. Hinglish and Hindi for "per month" and "Starts in 3 days".
// Fakes only: no database, network or AI. Phone numbers and names are made up.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/round6-proposal.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE } from "../pricing-answers.js";
import { localTimeline, shortSummaryLines, splitItems, stripListMarker, summaryFeatures } from "../summary.js";
import { singleIncludes } from "../quote.js";
import { businessTypeOf, proposalTitle, withTitle } from "../proposal-title.js";
import { createTexts } from "../brain/messages.js";
import { defaultIncludes } from "../sales/plan-includes.js";
import { buildPlanOptions, tailorPlanOptions } from "../sales/options-api.js";
import { buildProposal, buildProposalTitle, includedLines } from "../sales/proposal-doc.js";
import { formatPrice, formatRange } from "../sales/pricing.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919000000061";
const T0 = Date.UTC(2026, 11, 31, 6, 0);
const CLIENT = { id: "c61", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
];
const FLOWS = {
  social_media_marketing_organic: {
    id: "social_media_marketing_organic",
    name: "Social Media Marketing",
    questions: [
      { slug: "platforms", text: "Which platforms should we manage?", type: "multi_option", options: ["Meta (Facebook, Instagram)", "YouTube", "LinkedIn"], required: true },
      { slug: "posts_per_month", text: "How many posts do you need each month?", type: "single_option", options: ["8 posts", "12 posts", "20 posts"], required: true },
    ],
  },
  website_uiux: {
    id: "website_uiux",
    name: "Web Development",
    questions: [
      { slug: "page_count", text: "How many pages do you need?", type: "input", required: true },
      { slug: "features", text: "Which features do you need?", type: "multi_option", options: ["Property listings", "3D Walkthrough", "Online payments", "Blog"], required: false },
    ],
  },
};
// The code lists a real estate website used to get (sales/answers.js MUST_HAVES) and the padding.
const INVENTED_RE = /enquiry form|location maps?|photo galler|WhatsApp chat|project manager|daily updates|pooch(?:h)?taach|पूछताछ/i;

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const priceCard = (out) => out.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:")));
const timesIn = (text, re) => (String(text).match(re) || []).length;

const setup = ({ lang = null, table = DEFAULT_PRICE_TABLE } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const box = { user: { ...CLIENT }, projects: new Map(), calls: [] };
  const platform = {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => FLOWS[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    // A writer that heads the proposal with the client's first message (what the senior saw).
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.seed || "Gym Instagram, budget 8000 mahina"}\n\n**Project Name:** ${draft.seed || "x"}\n\n## Overview\n${draft.description || ""}` }),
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
    calls: { start: [] },
    handle: async (turn) => {
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      salesFlow.calls.start.push(input);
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
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => null },
    getPriceTable: async () => table,
    salesFlow,
    isSalesFlowEnabled: () => true,
    recordFunnelStep: async () => {},
  });
  let first = true;
  const say = async (text, buttonId = null) => {
    if (lang && first) {
      const session = await store.load(PHONE);
      session.state = { ...(session.state || {}), lang };
      await store.save(session);
    }
    first = false;
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    return sender.outbox.slice(before);
  };
  const created = () => box.calls.find((call) => call[0] === "create")?.[1] || null;
  return { say, store, platform, salesFlow, created };
};

/** Answers whatever the bot asks next with `answers` (in order) until the price card comes. */
const toPriceCard = async (run, answers) => {
  let out = [];
  for (const answer of answers) {
    out = Array.isArray(answer) ? await run.say(answer[0], answer[1]) : await run.say(answer);
    if (priceCard(out)) return out;
  }
  return out;
};

const acceptCard = async (run, out) => run.say("", buttonIds(priceCard(out)).find((id) => id.startsWith("wa_accept:")));

// ------------------------------------------------------------------ 5. text faults (pure)
test("text: list markers go, digits in an item stay; no split inside brackets; a thousands comma is not a separator", () => {
  assert.equal(stripListMarker("3D Walkthrough"), "3D Walkthrough");
  assert.equal(stripListMarker("2. 3D Walkthrough"), "3D Walkthrough");
  assert.equal(stripListMarker("- 8 posts"), "8 posts");
  assert.equal(stripListMarker("• 360 view"), "360 view");
  assert.deepEqual(splitItems("Meta (Facebook, Instagram), 8 posts"), ["Meta (Facebook, Instagram)", "8 posts"]);
  assert.deepEqual(splitItems("Meta (Facebook and Instagram) and YouTube"), ["Meta (Facebook and Instagram)", "YouTube"]);
  assert.deepEqual(splitItems("Instagram aur Facebook; reels"), ["Instagram", "Facebook", "reels"]);
  assert.deepEqual(splitItems("budget ₹5,000, menu", { words: false }), ["budget ₹5,000", "menu"]);
  assert.deepEqual(splitItems("[a, b], c"), ["[a, b]", "c"]);
});

// ------------------------------------------------------------------ 2. named details (pure)
test("named details: counts, pages, platforms, features and languages the client named; a bare count gets its noun", () => {
  const draft = {
    seed: "Gym Instagram, budget 8000 mahina, 4 reels too",
    features: ["3D Walkthrough"],
    flow: {
      answers: {
        platforms: { q: "Which platforms should we manage?", a: "Meta (Facebook, Instagram), YouTube", multi: true },
        posts_per_month: { q: "How many posts do you need each month?", a: "8" },
        page_count: { q: "How many pages do you need?", a: "6 pages" },
        content_language: { q: "Which language should the posts be in?", a: "Hindi" },
        look: { q: "What look do you like?", a: "Modern" },
        budget: { q: "What is your budget?", a: "₹8,000" },
        timeline: { q: "When do you need it?", a: "2 weeks" },
      },
    },
  };
  assert.deepEqual(summaryFeatures(draft), ["3D Walkthrough", "Meta (Facebook, Instagram)", "YouTube", "8 posts", "6 pages", "Hindi", "4 reels"]);
  // The same count said twice is one detail.
  assert.deepEqual(summaryFeatures({ seed: "8 posts a month for my gym", flow: { answers: { posts_per_month: { q: "How many posts a month?", a: "8 posts" } } } }), ["8 posts"]);
});

test("named details are never dropped from what's included; a plan item for the same thing goes", () => {
  const list = singleIncludes({ base: ["12 posts a month", "reels", "captions"], features: ["Instagram", "Meta (Facebook, Instagram)", "8 posts"], max: 4 });
  assert.deepEqual(list, ["Instagram", "Meta (Facebook, Instagram)", "8 posts", "reels"]);
  const many = Array.from({ length: 10 }, (_, i) => `feature ${i + 1}`);
  assert.equal(singleIncludes({ base: ["x item"], features: many, max: 8 }).length, 10, "the client's ten details all stay");
});

// ------------------------------------------------------------------ 1. nothing invented (pure)
test("what's included: the row's own list only (rowOnly); no business lists or padding; ads keep the client's platform", () => {
  const plain = { id: "web_business", service: "website", scenario: "Business website", low: 10000, high: 25000, unit: "one_time", time: "2 to 3 weeks" };
  const none = defaultIncludes({ row: plain, business: "real_estate", text: "real estate website", rowOnly: true });
  assert.deepEqual(none, { basic: [], recommended: [] }, "no MUST_HAVES list for a row without its own");
  const old = defaultIncludes({ row: plain, business: "real_estate", text: "real estate website", minItems: 3 });
  assert.match(old.recommended.join(", "), /enquiry form/, "the old code list (kept for the Sales Bot's option texts)");
  const own = { ...plain, includes: { basic: ["5 pages", "contact form"], recommended: [] } };
  assert.deepEqual(defaultIncludes({ row: own, business: "real_estate", rowOnly: true }), { basic: ["5 pages", "contact form"], recommended: ["5 pages", "contact form"] });
  const ads = { id: "ads_mgmt", service: "ads", scenario: "Ads management", low: 2000, high: 20000, unit: "month", includes: { basic: ["ads on both Google and Meta", "weekly report"], recommended: [] } };
  assert.deepEqual(defaultIncludes({ row: ads, text: "only Meta ads please", rowOnly: true }).basic, ["ads on Meta (Facebook and Instagram)", "weekly report"]);
});

test("what's included: no model call rewrites the row's list; the client's named features go first", async () => {
  const row = { id: "web_business", service: "website", scenario: "Business website", low: 10000, high: 25000, unit: "one_time", time: "2 to 3 weeks", includes: { basic: ["5 pages"], recommended: ["8 pages", "blog"] } };
  const plan = buildPlanOptions({ row, text: "real estate website", rowOnly: true });
  assert.equal(plan.rowOnly, true);
  assert.deepEqual(plan.recommended.includes, ["8 pages", "blog"]);
  let asked = 0;
  const ask = async () => {
    asked += 1;
    return JSON.stringify({ basic: ["enquiry form", "location map"], recommended: ["enquiry form", "location map", "photo gallery"] });
  };
  const tailored = await tailorPlanOptions({ options: plan, row, text: "I need a website for my real estate business with property listings", ask });
  assert.equal(asked, 0, "no AI call");
  assert.deepEqual(tailored.recommended.includes, ["property listings", "8 pages", "blog"]);
  assert.doesNotMatch(JSON.stringify(tailored), INVENTED_RE);
});

// ------------------------------------------------------------------ 3. the title (pure)
test("title: the business name, else the business type and the service; never budget words or the first message", () => {
  const t = createTexts({}, "en");
  assert.equal(proposalTitle({ businessName: "Iron Paradise", businessType: "Gym", service: "Social Media Marketing", t }), "Social Media Marketing for Iron Paradise");
  assert.equal(proposalTitle({ businessType: "gym", service: "Social Media Marketing", t }), "Gym: Social Media Marketing");
  assert.equal(proposalTitle({ businessType: "gym", service: "Social Media Marketing" }), "Gym: Social Media Marketing", "without texts too");
  assert.equal(proposalTitle({ businessType: "budget 8000 mahina", service: "Social Media Marketing" }), "Social Media Marketing");
  assert.equal(proposalTitle({ service: "Web Development (UI/UX)" }), "Web Development");
  // The admin's own words (Messages → labels.project_title_type).
  assert.equal(proposalTitle({ businessType: "gym", service: "SEO", t: createTexts({ "labels.project_title_type": "{service} for a {business}" }, "en") }), "SEO for a Gym");
  assert.equal(businessTypeOf({ texts: ["Gym Instagram, budget 8000 mahina"] }), "Gym");
  assert.equal(businessTypeOf({ texts: ["I need a website for my real estate business with property listings"] }), "Real estate");
  assert.equal(businessTypeOf({ businessText: "budget 8000", business: "salon_gym" }), "Salon");
  assert.equal(businessTypeOf({ texts: ["hello"] }), null);
  assert.equal(withTitle("# Gym Instagram, budget 8000 mahina\n\n**Project Name:** Gym Instagram, budget 8000 mahina\n\nBody", "Gym: Social Media Marketing"), "# Gym: Social Media Marketing\n\n**Project Name:** Gym: Social Media Marketing\n\nBody");
  assert.equal(withTitle("Body only", "Gym: SEO"), "# Gym: SEO\n\nBody only");
  // The Sales Bot's proposal.
  assert.equal(buildProposalTitle({ brief: { businessName: "Brew Point" }, serviceTitle: "Website Development" }), "Website Development for Brew Point");
  assert.equal(buildProposalTitle({ brief: { business: "salon_gym", businessText: "gym" }, serviceTitle: "Social Media Management" }), "Gym: Social Media Management");
  assert.equal(buildProposalTitle({ brief: { business: "salon_gym", businessText: "gym instagram, budget 8000 mahina" }, serviceTitle: "Social Media Management" }), "Salon: Social Media Management");
});

// ------------------------------------------------------------------ 4 + 6. times (pure)
test("times: the price table's usual times in Hinglish and Hindi; 'per month' is 'har mahine'; the card shows the row's time only", () => {
  assert.equal(localTimeline("Starts in 3 days", "hinglish"), "3 din mein shuru");
  assert.equal(localTimeline("Starts in 3 days", "hi"), "3 दिन में शुरू");
  assert.equal(localTimeline("Live in 2 days", "hinglish"), "2 din mein live");
  assert.equal(localTimeline("Results in 2 to 3 months", "hi"), "2 से 3 महीने में नतीजे");
  assert.equal(localTimeline("Same or next day", "hinglish"), "Usi din ya agle din");
  assert.equal(localTimeline("Ongoing", "hi"), "लगातार");
  assert.equal(localTimeline("5 to 7 days", "hinglish"), "5 se 7 din");
  assert.equal(localTimeline("Starts in 3 days", "en"), "Starts in 3 days");
  assert.equal(localTimeline("do hafte mein chahiye", "hinglish"), "do hafte mein chahiye", "the client's own words stay");
  assert.equal(formatPrice(13000, "month", "hinglish"), "₹13,000 har mahine");
  assert.equal(formatRange({ low: 10000, high: 30000, unit: "month" }, "hinglish"), "₹10,000 se ₹30,000 har mahine");
  assert.equal(createTexts({}, "hinglish")("labels.per_month"), "har mahine");
  assert.equal(createTexts({}, "hi")("labels.per_month"), "प्रति माह");
  const draft = { serviceName: "Web Development", timeline: "2 to 3 weeks", timelineFromPrice: true };
  const lines = shortSummaryLines({ state: draft, row: { time: "5 to 7 days" }, language: "hinglish", onlyRowTime: true });
  assert.ok(lines.includes("Samay: 5 se 7 din"));
  assert.doesNotMatch(lines.join("\n"), /2 se 3 hafte/);
  assert.match(shortSummaryLines({ state: draft, row: { time: "5 to 7 days" }, language: "en" }).join("\n"), /Timeline: 2 to 3 weeks/, "other callers keep the client's timeline");
});

// ------------------------------------------------------------------ the chats (Bot Control engine, live)
test("chat (English): real estate website → only what the client named, no invented parts, one time, the real title", async () => {
  const run = setup();
  const out = await toPriceCard(run, [
    "I need a website for my real estate business Skyline Homes with property listings and a 3D Walkthrough of each flat",
    "6 pages",
    "Property listings, 3D Walkthrough",
    ["", "wa_tl:t2"],
  ]);
  const card = bodyOf(priceCard(out));
  const included = (body) => body.split("What's included:\n")[1].split("\n\n")[0].split("\n").map((line) => line.replace(/^• /, ""));
  assert.deepEqual(included(card).sort(), ["3D Walkthrough", "6 pages", "Property listings"], "only what the client named (this row has no list of its own)");
  assert.doesNotMatch(card, /D Walkthrough(?<!3D Walkthrough)|^• D /m);
  assert.doesNotMatch(card, INVENTED_RE);
  assert.equal(timesIn(card, /\b\d+ to \d+ weeks\b|\b1 month\b/g), 1, "one time in the message");
  assert.match(card, /Timeline: 3 to 4 weeks/, "the chosen row's time (Premium or 3D website)");
  const pay = await acceptCard(run, out);
  const saved = run.created();
  assert.equal(saved.draft.title, "Web Development for Skyline Homes");
  assert.match(saved.markdown, /^# Web Development for Skyline Homes$/m);
  assert.match(saved.markdown, /\*\*Project Name:\*\* Web Development for Skyline Homes/);
  assert.match(saved.markdown, /### ₹[\d,]+ \+ 18% GST\n(?:- (?:6 pages|Property listings|3D Walkthrough)\n){3}\n/);
  const priceList = saved.markdown.split(/### ₹[\d,]+ \+ 18% GST\n/)[1].split("\n\n")[0];
  assert.doesNotMatch(priceList, INVENTED_RE, "the proposal's list has nothing invented");
  assert.match(allText(pay), /Your proposal \*Web Development for Skyline Homes\*/);
});

test("chat (English): a price row with its own list → that list plus what the client named, nothing else", async () => {
  const rows = DEFAULT_PRICE_TABLE.rows.map((row) => (row.id === "web_premium" ? { ...row, includes: { basic: ["up to 6 pages", "contact form"], recommended: ["up to 10 pages", "contact form", "3D property tour"] } } : row));
  const run = setup({ table: { ...DEFAULT_PRICE_TABLE, rows } });
  const out = await toPriceCard(run, ["I need a website for my real estate business", "6 pages", "Property listings, 3D Walkthrough", ["", "wa_tl:t2"]]);
  const card = bodyOf(priceCard(out));
  const included = card.split("What's included:\n")[1].split("\n\n")[0].split("\n").map((line) => line.replace(/^• /, ""));
  assert.deepEqual(included, ["6 pages", "Property listings", "3D Walkthrough", "contact form"], "the client's details, then the row's items that are not the same thing");
  assert.doesNotMatch(card, INVENTED_RE);
});

test("chat (Hinglish): 'Gym Instagram, budget 8000 mahina' → title 'Gym: Social Media Marketing', 8 posts listed, Hinglish time and month", async () => {
  const run = setup({ lang: "hinglish" });
  const out = await toPriceCard(run, ["Gym Instagram, budget 8000 mahina", "Meta (Facebook, Instagram)", "8 posts", ["", "wa_tl:t2"], ["", "wa_tl:t2"]]);
  const card = bodyOf(priceCard(out));
  assert.match(card, /• 8 posts/);
  assert.doesNotMatch(card, /per month|starts in|Usual time|a month/i, "no English in a Hinglish card");
  assert.match(card, /har mahine/);
  assert.equal(timesIn(card, /3 din mein shuru/g), 1, "the row's time, once");
  assert.doesNotMatch(card, /1 mahina|2 se 3 hafte/, "never a second time");
  assert.doesNotMatch(card, INVENTED_RE);
  await acceptCard(run, out);
  const saved = run.created();
  assert.equal(saved.draft.title, "Gym: Social Media Marketing");
  assert.doesNotMatch(saved.markdown, /^# .*budget/im);
  assert.doesNotMatch(saved.markdown, /Project Name:\*\* Gym Instagram/);
  assert.match(saved.markdown, /^- 8 posts$/m);
});

test("chat (English and Hindi): Meta (Facebook, Instagram) is one line, 8 posts is listed, Hindi month and time", async () => {
  for (const [lang, month, time] of [
    [null, /a month/, /starts in 3 days/],
    ["hi", /प्रति माह/, /3 दिन में शुरू/],
  ]) {
    const run = setup({ lang });
    await run.say("", "wa_new");
    await run.say("", "wa_svc:social_media_marketing_organic");
    const out = await toPriceCard(run, ["Meta (Facebook, Instagram)", "8 posts", ["", "wa_tl:t2"]]);
    const card = bodyOf(priceCard(out));
    assert.match(card, /\n• Meta \(Facebook, Instagram\)\n• 8 posts/, `one line each (${lang || "en"})`);
    assert.doesNotMatch(card, /• Meta \(Facebook\n|• Instagram\)/);
    assert.match(card, month);
    assert.equal(timesIn(card, new RegExp(time.source, "g")), 1);
    assert.doesNotMatch(card, INVENTED_RE);
  }
});

test("chat: a budget picks a cheaper row → only that row's time, never the first row's next to it; the project keeps it", async () => {
  for (const [lang, first, notSure, rowTime, otherTime] of [
    [null, "I need a business website for my cafe, budget 7000", "not sure", /5 to 7 days/g, /2 to 3 weeks/],
    ["hinglish", "Meri cafe ke liye business website chahiye, budget 7000 hai", "pata nahi", /5 se 7 din/g, /2 se 3 hafte/],
  ]) {
    const run = setup({ lang });
    const out = await toPriceCard(run, [first, "5", "Blog", notSure]);
    const card = bodyOf(priceCard(out));
    const { draft } = await run.store.load(PHONE);
    assert.equal(draft.quote.rowId, "web_landing", "the budget picked the 1 page row");
    assert.equal(timesIn(card, rowTime), 1, `the chosen row's time once (${lang || "en"})`);
    assert.doesNotMatch(card, otherTime, "never the business website row's time");
    await acceptCard(run, out);
    assert.equal(run.created().draft.timeline, "5 to 7 days", "the project's timeline is the row sold");
  }
});

// ------------------------------------------------------------------ the Sales Bot's proposal (sales/proposal-doc.js)
test("Sales Bot proposal: what's included is the row's own list plus what the client said; the title is the business type and service", () => {
  const row = { id: "web_business", service: "website", scenario: "Business website, 5 to 8 pages", low: 10000, high: 25000, unit: "one_time", time: "2 to 3 weeks" };
  const options = { scenario: row.scenario, time: row.time, unit: "one_time", gstRate: 0.18, rowId: row.id };
  const brief = { services: ["website"], business: "real_estate", businessText: "real estate", topics: { must_haves: { a: "property listings, 3D Walkthrough", svc: "website" } } };
  // The written option texts (AI or the code lists) that added parts nobody asked for.
  const written = { basic: "property listings, an enquiry form, WhatsApp chat", recommended: "all that + photo galleries, location maps" };
  assert.match(includedLines({ brief, includes: written, chosenOption: "recommended", options }).join("\n"), /enquiry form/, "callers without a row: as before");
  const lines = includedLines({ brief, includes: written, chosenOption: "recommended", options, row });
  assert.deepEqual(lines, ["Must haves: property listings, 3D Walkthrough"]);
  assert.doesNotMatch(lines.join("\n"), INVENTED_RE);
  const own = { ...row, includes: { basic: ["5 pages", "contact form"], recommended: [] } };
  assert.deepEqual(includedLines({ brief, includes: written, chosenOption: "recommended", options, row: own }), ["5 pages, contact form", "Must haves: property listings, 3D Walkthrough"]);
  assert.deepEqual(includedLines({ brief, includes: written, chosenOption: "basic", options, row: null }), ["Must haves: property listings, 3D Walkthrough"], "an unknown row: nothing invented either");

  const gym = {
    services: ["social"],
    business: "salon_gym",
    businessText: "gym",
    topics: { social_platforms: { a: "Meta (Facebook, Instagram)", svc: "social" }, posts_per_month: { a: "8 posts", svc: "social" } },
  };
  const social = { id: "social_monthly", service: "social", scenario: "Posts and reels, monthly", low: 10000, high: 30000, unit: "month", time: "Starts in 3 days" };
  const { title, markdown, draft } = buildProposal({ brief: gym, options: { scenario: social.scenario, time: social.time, unit: "month", gstRate: 0.18, rowId: social.id }, chosenOption: "basic", amount: 10000, includes: written, row: social });
  assert.equal(title, "Gym: Social Media Management");
  assert.match(markdown, /^# Gym: Social Media Management$/m);
  assert.match(markdown, /^- Platforms: Meta \(Facebook, Instagram\)$/m, "one line, brackets kept");
  assert.match(markdown, /^- Posts a month: 8 posts$/m, "the count the client named");
  assert.doesNotMatch(markdown.split("## What's Included")[1].split("## Price")[0], INVENTED_RE);
  assert.equal(timesIn(markdown, /Starts in 3 days/g), 1, "one time: the row's");
  assert.deepEqual(draft.features, ["Platforms: Meta (Facebook, Instagram)", "Posts a month: 8 posts"]);
});

test("chat: 'too expensive' at a row without its own list → what it includes is never empty or invented", async () => {
  const run = setup();
  await run.say("", "wa_new");
  await run.say("", "wa_svc:social_media_marketing_organic");
  await toPriceCard(run, ["YouTube", "20 posts", ["", "wa_tl:t2"]]);
  const out = await run.say("too expensive");
  const text = allText(out);
  assert.doesNotMatch(text, /includes \.|includes ,|with \.|with ,/);
  assert.doesNotMatch(text, INVENTED_RE);
  assert.match(text, /includes YouTube, 20 posts/);
});
