// The review fixes (B1–B14) for the sales flow: wrong service, reels, brand names, new project reset,
// plan contents, product counts, welcome back, "Talk to a human", hand-off chat, language, STOP,
// smaller start, button labels and no stalls. Fakes only: no DB, no network, no real LLM.
import test from "node:test";
import assert from "node:assert/strict";

import { createUnderstander, extractFields, isTimePhrase, addsService } from "../understand.js";
import { createPlanner } from "../planner.js";
import { createReplyChecker } from "../checker.js";
import { createResponder } from "../responder.js";
import { createMemorySettingsStore, DEFAULT_SETTINGS } from "../settings.js";
import { detectLanguage } from "../language.js";
import { smallerScope, findRow } from "../pricing.js";
import { MAX_BUTTON_TITLE, bankQuestion, getAnswer, label } from "../answers.js";
import { matchOption } from "../validate.js";
import { createHandoff, chatChunks, chatLines, HANDOFF_CHAT } from "../handoff.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createSalesScheduler } from "../followups.js";
import { FALLBACK_LABELS, FALLBACK_TEXT, withDeadline } from "../sales-flow.js";
import {
  PHONE,
  allText,
  bodyOf,
  buttonIds,
  buttonTitles,
  ctaUrl,
  makeHandoff,
  makeInspiration,
  makePayments,
  makePlatform,
  quiet,
  rowIds,
  setupSales,
  startSales,
} from "./flow-fakes.helper.mjs";

const table = DEFAULT_SETTINGS.price_table;
const LANGS = ["en", "hi", "hinglish"];

/** The real understander/planner/checker/responder without an LLM (the rules and the question bank). */
const realBrain = () => {
  const settings = createMemorySettingsStore({});
  const checker = createReplyChecker({ llm: null, settings, logger: quiet, judge: true });
  return {
    understander: createUnderstander({ llm: null, logger: quiet }),
    planner: createPlanner({ llm: null, logger: quiet, checker }),
    extraDeps: { checker, responder: createResponder({ llm: null, checker, logger: quiet }), logger: quiet },
  };
};
const setupReal = (options = {}) => {
  const brain = realBrain();
  return setupSales({
    understander: brain.understander,
    planner: brain.planner,
    inspiration: makeInspiration({ links: [] }),
    ...options,
    extraDeps: { ...brain.extraDeps, ...(options.extraDeps || {}) },
  });
};
const choicesOf = (entry) => (buttonIds(entry).length ? buttonIds(entry) : rowIds(entry));
/** Taps the first choice of each question (or types a reply) until the options are out. */
const answerUntilOptions = async (s, out, { typed = "Delhi NCR", max = 8 } = {}) => {
  const seen = [...out];
  for (let i = 0; i < max && (await s.lead()).stage !== "options"; i += 1) {
    const ids = choicesOf(seen.at(-1)).filter((id) => id !== "ws_talk");
    ({ out } = ids.length ? await s.say("", ids[0]) : await s.say(typed));
    seen.push(...out);
  }
  return seen;
};

// ------------------------------------------------------------------ B1 wrong service
test("B1: ads on a platform are ads (never social or website); performance / paid / lead ads too", () => {
  for (const text of [
    "I want Instagram ads for my clothing brand",
    "Meta ads for my Shopify store",
    "Google ads for my website",
    "I need performance marketing for my gym",
    "paid ads for my salon",
    "lead ads for my real estate business",
    "promote my new collection on instagram",
  ]) {
    assert.deepEqual(extractFields(text, {}).services, ["ads"], text);
  }
  // what they own is context, not a second service
  assert.deepEqual(extractFields("I need SEO for my website", {}).services, ["seo"]);
  assert.deepEqual(extractFields("website for my online store", {}).services, ["store"]);
  // a second service only when it is clearly added
  assert.deepEqual(extractFields("I need a website and a logo", {}).services, ["website", "logo"]);
  const also = extractFields("also need a logo", {});
  assert.deepEqual(also.services, ["logo"]);
  assert.equal(also.alsoWants, true);
  assert.equal(addsService("also need a logo"), true);
  assert.equal(addsService("need a logo"), false);
});

test("B1: the three ads requests get the ads questions and the ads price (ads_mgmt), through the flow", async () => {
  for (const text of ["I want Instagram ads for my clothing brand", "Meta ads for my Shopify store", "Google ads for my website"]) {
    const s = setupReal();
    await startSales(s);
    const { out } = await s.say(text);
    const all = await answerUntilOptions(s, out);
    const lead = await s.lead();
    assert.deepEqual(lead.brief.services, ["ads"], text);
    assert.equal(lead.stage, "options", text);
    assert.equal(lead.options.rowId, "ads_mgmt", text);
    const chat = allText(all);
    assert.match(chat, /promote/i, `${text}: the ads questions`);
    assert.doesNotMatch(chat, /What should the website do|Which platforms/i, `${text}: no website/social questions`);
    assert.match(chat, /a month/, `${text}: a monthly price`);
  }
});

test("B1: a tapped service stays the main one; a typed detail never swaps it", async () => {
  const s = setupReal();
  await startSales(s);
  await s.say("Online Ads", "ws_svc:ads");
  await s.say("Clothing / Fashion", "ws_biz:clothing");
  await s.say("promote my new collection on instagram");
  let lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["ads"]);
  assert.equal(lead.brief.serviceBy, "tap");

  // "also need a logo": added as a second service, not saved as the answer, the question again
  const w = setupReal();
  await startSales(w);
  await w.say("Website", "ws_svc:website");
  await w.say("Restaurant / Cafe", "ws_biz:restaurant");
  const pendingTopic = (await w.lead()).brief.pending?.topic;
  const { out } = await w.say("also need a logo");
  lead = await w.lead();
  assert.deepEqual(lead.brief.services, ["website", "logo"]);
  assert.match(bodyOf(out[0]), /Noted, I'll add logo to your plan\./);
  assert.equal(lead.brief.topics?.[pendingTopic], undefined, "not saved as the answer");
  assert.equal(lead.brief.pending?.topic, pendingTopic, "the same question again");
});

// ------------------------------------------------------------------ B2 reels
test("B2: reels alone are video; with a social cue they are social media; never both", () => {
  assert.deepEqual(extractFields("10 reels a month for my gym", {}).services, ["video"]);
  assert.deepEqual(extractFields("Reels for my gym every month", {}).services, ["video"]);
  assert.deepEqual(extractFields("posts and reels for my cafe Instagram", {}).services, ["social"]);
  for (const text of ["10 reels a month for my gym", "posts and reels for my cafe Instagram", "reel editing for my salon"]) {
    const services = extractFields(text, {}).services || [];
    assert.ok(!(services.includes("video") && services.includes("social")), text);
  }
});

// ------------------------------------------------------------------ B3 brand name
test("B3: time words and platforms are never the business name; a real name still is", async () => {
  for (const phrase of ["every month", "this week", "per day", "asap", "right now", "har mahine"]) assert.equal(isTimePhrase(phrase), true, phrase);
  assert.equal(isTimePhrase("Brew Point"), false);
  assert.equal(extractFields("Reels for my gym every month", {}).businessName, undefined);
  assert.equal(extractFields("I need a website for my clinic this week", {}).businessName, undefined);
  assert.equal(extractFields("posts and reels for my cafe Instagram", {}).businessName, undefined);
  assert.equal(extractFields("manage my cafe page", {}).businessName, undefined);
  assert.equal(extractFields("website for my cafe Brew Point", {}).businessName, "Brew Point");
  assert.equal(extractFields("logo for my bakery called Sweet Tooth", {}).businessName, "Sweet Tooth");

  // the AI's guess is checked the same way (and it never adds a second service on its own)
  const llm = {
    complete: async () => ({ content: JSON.stringify({ intent: "answer", fields: { services: ["video", "social"], businessName: "every month" }, language: "en" }) }),
  };
  const result = await createUnderstander({ llm, logger: quiet }).understand({ text: "Reels for my gym every month", lead: { brief: {} }, pending: null, stage: "hello", history: [] });
  assert.deepEqual(result.fields.services, ["video"]);
  assert.equal(result.fields.businessName, undefined);
});

// ------------------------------------------------------------------ B4 new project
const SERVICES_LIST = async () => [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
  { id: "paid_advertising_performance", name: "Performance Marketing" },
];
const SOCIAL_AD = { headline: "Grow your Instagram with social media management", source_type: "ad", ctwa_clid: "c1" };

test("B4: a social ad lead with a priced plan asks for SEO → a fresh project, no old plan, the ad not applied again", async () => {
  const s = setupReal({ platform: makePlatform({ listServices: SERVICES_LIST }) });
  let { out } = await s.say("Hi", null, { referral: SOCIAL_AD });
  await answerUntilOptions(s, out);
  let lead = await s.lead();
  assert.equal(lead.stage, "options");
  assert.deepEqual(lead.brief.services, ["social"]);
  const oldTopics = Object.keys(lead.brief.topics || {});
  assert.ok(oldTopics.length > 0);

  ({ out } = await s.say("I need SEO for my dental clinic in Delhi"));
  lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["seo"]);
  assert.equal(lead.brief.businessText, "dental clinic");
  assert.equal(lead.brief.city, "Delhi");
  assert.equal(lead.options?.rowId, undefined, "the old plan is gone");
  assert.notEqual(lead.stage, "options");
  for (const topic of oldTopics) assert.equal(lead.brief.topics?.[topic], undefined, `old answer ${topic} cleared`);
  assert.equal(lead.brief.refChecked, true, "the old ad shaped only the first project");
  assert.equal(lead.displayName, "Ravi Kumar", "who they are stays");
  const text = allText(out);
  assert.doesNotMatch(text, /2 options|didn.t get that/i);
  assert.doesNotMatch(text, /social media/i);
});

test("B4: handle(turn, { start: true }) mid-chat resets every project detail and starts from the new message", async () => {
  const s = setupReal({ platform: makePlatform({ listServices: SERVICES_LIST }) });
  await startSales(s);
  await s.say("Website", "ws_svc:website");
  await s.say("Restaurant / Cafe", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0").catch(() => null);
  let lead = await s.lead();
  await s.leadStore.replaceBrief(lead.id, { ...lead.brief, nameConfirmed: true });

  const session = await s.store.load(PHONE);
  const before = s.sender.outbox.length;
  const handled = await s.salesFlow.handle({ phone: PHONE, text: "Mujhe apne dental clinic ke liye SEO chahiye", session }, { start: true });
  assert.equal(handled, true);
  lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["seo"]);
  assert.equal(lead.brief.business, "clinic", "the new business, not the old restaurant");
  assert.equal(lead.brief.topics?.goal, undefined);
  assert.equal(lead.brief.nameConfirmed, true, "the name stays");
  assert.equal(lead.language, "hinglish", "the new message's language");
  assert.equal(lead.options?.rowId, undefined);
  assert.ok(s.sender.outbox.length > before, "the new project's first question");
  const reply = allText(s.sender.outbox.slice(before));
  assert.match(reply, /website ka link/i, "SEO's first question (their site), in Hinglish");
  assert.doesNotMatch(reply, /restaurant|cafe|What should the website do/i, "nothing of the old project");
});

// ------------------------------------------------------------------ B5 plan contents
test("B5: a logo plan names the logo in both options, a chatbot plan names the chatbot; no cafe parts", async () => {
  const responder = createResponder({ llm: null, logger: quiet });
  const logo = await responder.describeOptions({ brief: { services: ["logo"], business: "restaurant" }, options: { service: "branding", rowId: "brand_logo", scenario: "Logo" } });
  assert.match(logo.basic, /logo/i);
  assert.match(logo.recommended, /logo/i);
  assert.doesNotMatch(`${logo.basic} ${logo.recommended}`, /menu|google maps|table booking/i);
  for (const language of ["hi", "hinglish"]) {
    const local = await responder.describeOptions({ brief: { services: ["logo"], business: "restaurant" }, options: { service: "branding", rowId: "brand_logo", scenario: "Logo" }, language });
    assert.match(local.basic, /logo|लोगो/i, language);
    assert.match(local.recommended, /logo|लोगो/i, language);
  }
  const kit = await responder.describeOptions({ brief: { services: ["logo"] }, options: { service: "branding", rowId: "brand_kit", scenario: "Full brand kit (logo, colours, cards, social kit)" } });
  assert.match(kit.basic, /logo/i);
  const bot = await responder.describeOptions({ brief: { services: ["chatbot"], business: "restaurant" }, options: { service: "automation", rowId: "auto_chatbot", scenario: "WhatsApp or AI chatbot" } });
  assert.match(bot.basic, /chatbot/i);
  assert.doesNotMatch(`${bot.basic} ${bot.recommended}`, /menu|google maps/i);
  // the website still gets its business's must-haves
  const site = await responder.describeOptions({ brief: { services: ["website"], business: "restaurant" }, options: { service: "website", rowId: "web_business", scenario: "Business website, 5 to 8 pages" } });
  assert.match(site.basic, /menu/i);
});

test("B5: the AI gets the service and its own example; lists with another service's parts or without the logo are not used", async () => {
  const calls = [];
  const replyWith = (reply) => ({
    complete: async ({ messages }) => {
      calls.push(JSON.parse(messages.at(-1).content));
      return { content: JSON.stringify(reply) };
    },
  });
  const options = { service: "branding", rowId: "brand_logo", scenario: "Logo" };
  const brief = { services: ["logo"], business: "restaurant" };
  const leak = await createResponder({ llm: replyWith({ basic: "menu, google maps, whatsapp orders", recommended: "all that + table booking" }), logger: quiet }).describeOptions({ brief, options });
  assert.equal(calls[0].SERVICE, "logo");
  assert.match(calls[0].EXAMPLE.basic, /logo/i);
  assert.doesNotMatch(JSON.stringify(calls[0].EXAMPLE), /menu|google maps/i, "no cafe example for a logo");
  assert.match(leak.basic, /logo/i, "fallback used");
  assert.doesNotMatch(leak.basic, /menu/i);
  const noLogo = await createResponder({ llm: replyWith({ basic: "colour choices, brand fonts", recommended: "all that + visiting card design" }), logger: quiet }).describeOptions({ brief, options });
  assert.match(noLogo.recommended, /logo/i, "fallback used: the logo is in both");
  const good = await createResponder({ llm: replyWith({ basic: "logo in your style, colour choices", recommended: "all that + more logo options" }), logger: quiet }).describeOptions({ brief, options });
  assert.deepEqual(good, { basic: "logo in your style, colour choices", recommended: "all that + more logo options" });
});

// ------------------------------------------------------------------ B6 product count
test("B6: product count options are Less than 20 / 20 to 50 / More than 50, and every wording picks the right one", () => {
  assert.deepEqual(bankQuestion("product_count", "en").options, ["Less than 20", "20 to 50", "More than 50"]);
  assert.deepEqual(bankQuestion("product_count", "hi").options, ["20 से कम", "20 से 50", "50 से ज़्यादा"]);
  assert.deepEqual(bankQuestion("product_count", "hinglish").options, ["20 se kam", "20 se 50", "50 se zyada"]);
  const en = bankQuestion("product_count", "en").options;
  for (const [text, index] of [["Less than 20", 0], ["up to 20", 0], ["under 20", 0], ["20 tak", 0], ["20 se kam", 0], ["20 to 50", 1], ["20-50", 1], ["more than 50", 2], ["50+", 2], ["50 se zyada", 2]]) {
    assert.equal(matchOption(text, en), index, text);
  }
  assert.equal(matchOption("20 से कम", bankQuestion("product_count", "hi").options), 0);
  assert.equal(matchOption("up to 20", bankQuestion("product_count", "hinglish").options), 0);
  // an older button wording still matches the new reply
  assert.equal(matchOption("Less than 20", ["Up to 20", "20 to 50", "More than 50"]), 0);
});

// ------------------------------------------------------------------ B7 welcome back
test("B7: welcome back has [Continue] [New project] [Talk to a human]; New project is a fresh start that keeps the name", async () => {
  const s = setupSales();
  await startSales(s);
  await s.say("Website", "ws_svc:website");
  await s.say("Restaurant / Cafe", "ws_biz:restaurant");
  let { out } = await s.say("hi");
  assert.deepEqual(buttonIds(out[0]), ["ws_cont", "ws_new", "ws_talk"]);
  assert.deepEqual(buttonTitles(out[0]), ["Continue", "New project", "Talk to a human"]);
  ({ out } = await s.say("New project", "ws_new"));
  assert.equal(bodyOf(out[0]), getAnswer("hello", "en"));
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
  const lead = await s.lead();
  assert.equal(lead.stage, "hello");
  assert.equal((lead.brief.services || []).length, 0);
  assert.equal(lead.brief.business, undefined);
  assert.equal(lead.displayName, "Ravi Kumar");
  assert.equal(lead.options?.rowId, undefined);
});

test("B7: a paid project keeps going: no New project button there", async () => {
  const s = setupSales();
  await startSales(s);
  await s.say("Website", "ws_svc:website");
  const lead = await s.lead();
  await s.leadStore.update(lead.id, { stage: "paid", projectId: "proj_9", amount: 12000 });
  const { out } = await s.say("hi");
  const ids = out.flatMap(buttonIds);
  assert.ok(!ids.includes("ws_new"), JSON.stringify(ids));
});

test("B7: Hire an expert after a Hindi greeting: the sales hello in Hindi (the chat's language)", async () => {
  const s = setupSales();
  const { out } = await startSales(s, "नमस्ते");
  assert.equal(bodyOf(out[0]), getAnswer("hello", "hi"));
  assert.equal((await s.lead()).language, "hi");
});

// ------------------------------------------------------------------ B8 Talk to a human
test("B8: the client sees Talk to a human (never 'expert' for the hand-off), every label fits a button", () => {
  assert.equal(label("talk", "en"), "Talk to a human");
  assert.equal(FALLBACK_LABELS.talk, "Talk to a human");
  for (const language of LANGS) {
    for (const key of ["talk", "new_project", "smaller_start", "continue"]) {
      const title = label(key, language, { price: "₹1,00,000" });
      assert.ok(title.length > 0 && title.length <= MAX_BUTTON_TITLE, `${key}/${language}: ${title}`);
    }
    assert.doesNotMatch(label("talk", language), /expert|एक्सपर्ट/i, language);
    for (const key of ["talk_reply", "talk_prefill"]) assert.doesNotMatch(String(getAnswer(key, language, { id: "ABC123", business: "Cafe", service: "website", amount: "₹1" })), /expert|एक्सपर्ट/i, `${key}/${language}`);
  }
  for (const key of ["talk_reply", "talk_prefill"]) {
    const value = FALLBACK_TEXT[key];
    const texts = typeof value === "string" ? [value] : Object.values(value || {});
    for (const text of texts) assert.doesNotMatch(String(text), /expert/i, key);
  }
});

// ------------------------------------------------------------------ B9 hand-off with the chat
const IST = (iso) => new Date(`${iso}+05:30`).getTime();
const makeNotify = () => {
  const sent = { whatsapp: [], email: [], admin: [] };
  return {
    sent,
    notify: {
      whatsappTemplate: async (msg) => sent.whatsapp.push(msg),
      email: async (msg) => sent.email.push(msg),
      adminHandoff: async (msg) => sent.admin.push(msg),
    },
  };
};
const seedHandoffLead = async (store, brief = {}) => {
  const lead = await store.ensure("919876543210", { displayName: "Priya Sharma", language: "en" });
  return store.update(lead.id, { projectId: "cmproj00000000000abc123", amount: 18000, brief: { services: ["website"], business: "restaurant", businessText: "cafe", ...brief } });
};
const longChat = () =>
  Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: i === 17 ? "Open https://catalance.in/wa/continue?token=secret123 to see it" : i === 18 ? `m${i} ${"x".repeat(300)}` : `m${String(i).padStart(2, "0")} hello`,
  }));

test("B9: the Talk to a human number gets the alert, the proposal link and the last 15 messages (links hidden, ≤ 500 chars, one line)", async () => {
  const store = createMemoryLeadStore();
  const lead = await seedHandoffLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({
    settings: { get: async (key) => (key === "talk_to_expert" ? { number: "919111111111", alertWhatsapp: ["919222222222"], alertEmails: ["team@example.com"] } : null) },
    leadStore: store,
    notify,
    frontendUrl: "https://catalance.in",
    now: () => IST("2026-12-23T12:00:00"),
  });
  const result = await handoff.talkToExpert({ lead, project: { id: lead.projectId }, reason: "typed", chat: longChat() });
  assert.equal(result.alerted, true);
  const toTalk = sent.whatsapp.filter((m) => m.to === "919111111111");
  const toAlert = sent.whatsapp.filter((m) => m.to === "919222222222");
  assert.equal(toAlert.length, 1, "the other alert number gets the alert only");
  assert.equal(toTalk[0].title, "Talk to a human");
  assert.match(toTalk[0].message, /Proposal page: https:\/\/catalance\.in\//);
  assert.ok(toTalk.length >= 2 && toTalk.length <= 1 + HANDOFF_CHAT.chunks, `${toTalk.length} messages`);
  const chatMsgs = toTalk.slice(1);
  chatMsgs.forEach((m, i) => {
    assert.equal(m.title, `Chat ${i + 1}/${chatMsgs.length}: Priya Sharma`);
    assert.ok(m.message.length <= 500 && !/\n/.test(m.message), m.message);
  });
  const chatText = chatMsgs.map((m) => m.message).join(" | ");
  assert.doesNotMatch(chatText, /secret123|https?:\/\//, "sign-in links are never forwarded");
  assert.match(chatText, /\[link\]/);
  assert.doesNotMatch(chatText, /m04 /, "only the last 15");
  assert.match(chatText, /Lead: m06 hello/);
  assert.match(chatText, /Bot: m05 hello/);
  assert.match(sent.email[0].text, /Recent chat: /);
});

test("B9: the Talk number is also an alert number → one alert to it (then the chat), never two", async () => {
  const store = createMemoryLeadStore();
  const lead = await seedHandoffLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({
    settings: { get: async (key) => (key === "talk_to_expert" ? { number: "919111111111", alertWhatsapp: ["919111111111", "919222222222"] } : null) },
    leadStore: store,
    notify,
    now: () => IST("2026-12-23T12:00:00"),
  });
  await handoff.talkToExpert({ lead, reason: "button", chat: longChat().slice(-4) });
  const toTalk = sent.whatsapp.filter((m) => m.to === "919111111111");
  assert.equal(toTalk.filter((m) => m.title === "Talk to a human").length, 1);
  assert.equal(toTalk.filter((m) => /^Chat 1\/1/.test(m.title)).length, 1);
  assert.equal(sent.whatsapp.filter((m) => m.to === "919222222222").length, 1);
});

test("B9: chatLines / chatChunks keep at most 3 chunks of 480, newest kept", () => {
  const lines = chatLines(Array.from({ length: 15 }, (_, i) => ({ role: "user", content: `${i} ${"y".repeat(200)}` })));
  assert.equal(lines.length, 15);
  assert.ok(lines.every((line) => line.length <= HANDOFF_CHAT.entryChars + "Lead: ".length));
  const chunks = chatChunks(lines);
  assert.ok(chunks.length <= HANDOFF_CHAT.chunks);
  assert.ok(chunks.every((chunk) => chunk.length <= HANDOFF_CHAT.chunkChars));
  assert.match(chunks.at(-1), /Lead: 14 y/, "the newest message is kept");
});

test("B9: the flow passes the recent chat to the hand-off", async () => {
  const handoff = makeHandoff();
  const chats = [];
  const original = handoff.talkToExpert;
  handoff.talkToExpert = async (args) => {
    chats.push(args.chat);
    return original(args);
  };
  const s = setupSales({ handoff });
  await startSales(s);
  await s.say("Website", "ws_svc:website");
  await s.say("I want to talk to a person");
  assert.equal(chats.length, 1);
  const chat = chats[0];
  assert.ok(Array.isArray(chat) && chat.length >= 3 && chat.length <= 15);
  assert.equal(chat.at(-1).role, "user");
  assert.match(chat.at(-1).content, /talk to a person/);
  assert.ok(chat.some((entry) => entry.role === "assistant"));
});

// ------------------------------------------------------------------ B10 language
test("B10: a short message with one marker word never switches an English chat; a clear Hinglish sentence does", () => {
  for (const text of ["ok ji", "Namaste", "haan", "nahi", "bhai", "Ye Cafe"]) assert.equal(detectLanguage(text, "en"), "en", text);
  assert.equal(detectLanguage("haan", "hinglish"), "hinglish");
  assert.equal(detectLanguage("Can you make it in Hindi please, bhai?", "en"), "en");
  for (const text of ["Cafe website, kitna kharcha aayega?", "Mujhe ek website chahiye apni dukaan ke liye", "website ka price kya hai"]) {
    assert.equal(detectLanguage(text, "en"), "hinglish", text);
  }
  assert.equal(detectLanguage("मुझे वेबसाइट चाहिए", "en"), "hi");
});

// ------------------------------------------------------------------ B11 STOP / bot
test("B11: setOptOut and markBot are on the flow; STOP is permanent until START", async () => {
  const s = setupSales();
  assert.equal(typeof s.salesFlow.setOptOut, "function");
  assert.equal(typeof s.salesFlow.markBot, "function");
  assert.equal(await s.salesFlow.setOptOut("910000000000", true), false, "no lead: nothing to stop");
  assert.equal(await s.salesFlow.markBot("910000000000"), false);

  await startSales(s);
  await s.say("Website", "ws_svc:website");
  await s.say("STOP");
  let lead = await s.lead();
  assert.ok(lead.brief.optOut, "the agent's STOP reached the flow");
  assert.equal(lead.followUpsStopped, true);
  assert.equal(lead.nextFollowUpAt, null);

  // a later "hi" is answered, but follow-ups stay off
  await s.say("hi");
  lead = await s.lead();
  assert.ok(lead.brief.optOut);
  assert.equal(lead.followUpsStopped, true);
  assert.equal(lead.nextFollowUpAt, null);
  await s.say("Continue", "ws_cont");
  assert.equal((await s.lead()).followUpsStopped, true, "Continue does not undo STOP");
  assert.deepEqual(await s.salesFlow.onFailed({ lead }), { sent: false, via: "none", reason: "opted_out" }, "no payment nudge after STOP");

  // only START (setOptOut(phone, false)) turns them back on
  assert.equal(await s.salesFlow.setOptOut(PHONE, false), true);
  lead = await s.lead();
  assert.equal(lead.brief.optOut, undefined);
  assert.equal(lead.followUpsStopped, false);
});

test("B11: another business's bot: marked, no follow-ups and no team alerts; a button tap is a person again", async () => {
  const s = setupSales();
  await startSales(s);
  await s.say("Website", "ws_svc:website");
  assert.equal(await s.salesFlow.markBot(PHONE), true);
  let lead = await s.lead();
  assert.ok(lead.brief.bot);
  assert.equal(lead.followUpsStopped, true);

  const scheduler = createSalesScheduler({ prisma: null, leadStore: s.leadStore, settings: null, sendToLead: async () => ({ sent: false }), now: () => IST("2026-12-23T12:00:00"), random: () => 0.5, logger: quiet });
  assert.equal(scheduler.planFollowUp({ stage: "options", brief: { bot: { at: "x" } } }).nextFollowUpAt, null);
  assert.equal(scheduler.planFollowUp({ stage: "options", brief: { optOut: { at: "x" } } }).nextFollowUpAt, null);
  assert.ok(scheduler.planFollowUp({ stage: "options", brief: {} }).nextFollowUpAt);

  const store = createMemoryLeadStore();
  const botLead = await seedHandoffLead(store, { bot: { at: "x" } });
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: { get: async () => ({ alertWhatsapp: ["919222222222"], alertEmails: ["team@example.com"] }) }, leadStore: store, notify });
  await handoff.alertTeam({ lead: botLead, subject: "WhatsApp lead needs attention" });
  assert.equal(sent.whatsapp.length + sent.email.length + sent.admin.length, 0);

  await s.say("Restaurant / Cafe", "ws_biz:restaurant");
  lead = await s.lead();
  assert.equal(lead.brief.bot, undefined);
  assert.equal(lead.followUpsStopped, false);
});

// ------------------------------------------------------------------ B12 smaller start
test("B12: a smaller start is always the same service (else the same row's Basic)", () => {
  const row = (id) => findRow(table, id);
  assert.equal(smallerScope(table, { row: row("store_custom") }).rowId, "store_basic");
  const redesign = smallerScope(table, { row: row("web_redesign") });
  assert.equal(redesign.rowId, "web_redesign");
  assert.equal(redesign.sameRow, true);
  const bot = smallerScope(table, { row: row("auto_chatbot"), target: 5000 });
  assert.equal(bot.rowId, "auto_chatbot");
  assert.equal(bot.sameRow, true);
  assert.equal(smallerScope(table, { row: row("app_both") }).rowId, "app_one");
  for (const r of table.rows) {
    for (const target of [null, 1, Math.round(Number(r.low) / 2)]) {
      const scope = smallerScope(table, { row: r, target });
      assert.ok(scope, `${r.id}@${target}`);
      assert.equal(scope.service, r.service, `${r.id}@${target} → ${scope.rowId}`);
    }
  }
});

// ------------------------------------------------------------------ B13 button labels
test("B13: Go with ₹X when Recommended ₹X does not fit; Smaller start", () => {
  assert.equal(label("recommended", "en", { price: "₹23,000" }), "Recommended ₹23,000");
  assert.equal(label("recommended", "en", { price: "₹1,00,000" }), "Go with ₹1,00,000");
  assert.equal(label("smaller_start", "en"), "Smaller start");
  assert.equal(label("smaller_start", "hi"), "छोटी शुरुआत");
  assert.equal(label("smaller_start", "hinglish"), "Chhoti shuruaat");
  for (const language of LANGS) assert.ok(label("recommended", language, { price: "₹10,00,000" }).length <= MAX_BUTTON_TITLE, language);
});

// ------------------------------------------------------------------ B14 no stalls
const toOptions = async (s) => {
  await startSales(s);
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:1");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:2");
};

test("B14: withDeadline rejects with TIMEOUT and passes results/errors through", async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 10, "x"), (error) => error.code === "TIMEOUT");
  assert.equal(await withDeadline(async () => 7, 50), 7);
  await assert.rejects(withDeadline(async () => Promise.reject(Object.assign(new Error("no"), { code: "E1" })), 50), (error) => error.code === "E1");
});

test("B14: saving the proposal hangs → error + [Try again][Talk], team alert; Try again uses the late result (one project)", async () => {
  const platform = makePlatform();
  const create = platform.createProjectFromDraft;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let creates = 0;
  platform.createProjectFromDraft = async (args) => {
    creates += 1;
    await gate;
    return create(args);
  };
  const s = setupSales({ platform, extraDeps: { stepTimeoutMs: 30 } });
  await toOptions(s);
  let { out } = await s.say("", "ws_opt:recommended");
  assert.match(bodyOf(out[0]), /Here's what you told me/);
  const error = out.at(-1);
  assert.match(bodyOf(error), /something went wrong/i);
  assert.deepEqual(buttonIds(error), ["ws_retry", "ws_talk"]);
  assert.ok(s.handoff.calls.some((c) => c[0] === "alertTeam" && /proposal could not be saved/.test(c[1])));
  assert.notEqual((await s.lead()).stage, "proposal");

  release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  ({ out } = await s.say("Try again", "ws_retry"));
  assert.equal(creates, 1, "the late save is used, never a second project");
  assert.doesNotMatch(allText(out), /Here's what you told me/, "the summary is not sent twice");
  assert.ok(out.some((m) => ctaUrl(m) === "https://rzp.io/l/pp_1"));
  const lead = await s.lead();
  assert.equal(lead.stage, "proposal");
  assert.equal(lead.projectId, "proj_1");
});

test("B14: the pay link hangs → the proposal with [Try again][View proposal][Talk] + alert; Try again sends the link", async () => {
  const payments = makePayments();
  const realLink = payments.createLink;
  let hang = true;
  payments.createLink = (args) => (hang ? new Promise(() => {}) : realLink(args));
  const s = setupSales({ payments, extraDeps: { stepTimeoutMs: 30 } });
  await toOptions(s);
  let { out } = await s.say("", "ws_opt:basic");
  const retry = out.at(-1);
  assert.deepEqual(buttonIds(retry), ["ws_retrypay", "ws_view", "ws_talk"]);
  assert.match(bodyOf(retry), /couldn't create your payment link/);
  assert.ok(!out.some((m) => ctaUrl(m)), "no link yet");
  assert.ok(s.handoff.calls.some((c) => c[0] === "alertTeam" && /pay link/.test(c[1])));
  assert.equal((await s.lead()).stage, "proposal");

  hang = false;
  ({ out } = await s.say("Try again", "ws_retrypay"));
  assert.equal(bodyOf(out[0]), "Here's your payment link.");
  assert.match(ctaUrl(out[0]), /^https:\/\/rzp\.io\/l\/pp_/);
  assert.doesNotMatch(allText(out), /didn.t go through/i, "nothing failed: no 'payment failed' text");
});

test("B14: Razorpay down (RAZORPAY_ERROR) → Try again is offered too; not configured → the team sends it", async () => {
  const s = setupSales({ payments: makePayments({ failCreate: "RAZORPAY_ERROR" }) });
  await toOptions(s);
  let { out } = await s.say("", "ws_opt:basic");
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_retrypay", "ws_view", "ws_talk"]);
  ({ out } = await s.say("Try again", "ws_retrypay"));
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_retrypay", "ws_talk"], "still down: try again later");

  const t = setupSales({ payments: makePayments({ failCreate: "RAZORPAY_NOT_CONFIGURED" }) });
  await toOptions(t);
  ({ out } = await t.say("", "ws_opt:basic"));
  assert.match(bodyOf(out[1]), /payment link here shortly/);
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_talk", "ws_view"]);
});
