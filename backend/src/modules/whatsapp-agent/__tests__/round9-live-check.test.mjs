// Round 9 (senior's live check of 2 Jan, after the 7:21 pm deploy): the bot faults left for the developer.
//   1. Three services in one message after "restart" or on the service list gave only one service.
//   2. After "restart" the bot still offered a service of the old request ("Next: Social Media Marketing").
//   3. "I want to sell sarees online, 200 products" was not read as an online store.
//   4. "I also need Instagram ads" at a waiting price showed the old price card again.
//   5. "What's included" said "200 products" next to the same count in other words.
// The chats run through the REAL bot in the preview sandbox (no AI: the deterministic path).

import test from "node:test";
import assert from "node:assert/strict";

import { runPreviewTurn } from "../brain/preview.js";
import { FALLBACK_SERVICES } from "../platform.js";
import { guessServiceFromText } from "../question-flow.js";
import { addedServices, singleIncludes } from "../quote.js";
import { countKind, sameCountKind, tidyFeatures } from "../included-items.js";
import { requestedServiceKeys } from "../sales/understand.js";
import { DEFAULT_PRICE_ROWS } from "../sales/constants.js";
import { pickRow } from "../sales/pricing.js";
import { SELLS_ONLINE_RE } from "../../../lib/service-aliases.js";

const base = { listServices: async () => FALLBACK_SERVICES.map((service) => ({ ...service })), getServiceFlow: async () => null, parseBudget: async () => null };

const textOf = (entry) => {
  const interactive = entry.message?.interactive;
  if (!interactive) return String(entry.text || "");
  const buttons = (interactive.action?.buttons || []).map((button) => `[${button.reply?.id}|${button.reply?.title}]`);
  return [interactive.body?.text || "", ...buttons].join("\n");
};

/** Plays the turns (text, or { tap }) and returns every reply of each turn and the last state. */
const play = async (turns, persona = "client") => {
  let state = null;
  const replies = [];
  for (const turn of turns) {
    const out = await runPreviewTurn({
      basePlatform: base,
      persona,
      state,
      text: typeof turn === "string" ? turn : "",
      buttonId: typeof turn === "object" ? turn.tap : null,
      getChangeRounds: async () => 3,
      getInternational: async () => ({}),
    });
    state = out.state;
    replies.push(out.messages.map(textOf).join("\n---\n"));
  }
  return { replies, state };
};

const CAFE = "I need a website, Instagram management and a logo for my cafe in Mumbai. Total budget 20000. Need it in a month.";

test("restart forgets the services kept from the old request (never 'Next: <old service>')", async () => {
  const before = await play([CAFE]);
  assert.equal(before.state.session.state.serviceQueue?.items?.length, 2, "the cafe request keeps 2 services");
  const { state, replies } = await play([CAFE, "restart"]);
  assert.equal(state.session.state.serviceQueue, undefined, "restart drops the kept services");
  assert.equal(state.session.step, "wiz_service");
  assert.doesNotMatch(replies[1], /Social Media Marketing\*?\. Price it now/i);
});

test("a New project tap also forgets the kept services", async () => {
  const { state } = await play([CAFE, { tap: "wa_new" }]);
  assert.equal(state.session.state.serviceQueue, undefined);
});

test("three services typed on the service list after restart are priced one by one, the budget shared", async () => {
  const { replies, state } = await play([CAFE, "restart", "website, Instagram and logo, budget 20k"]);
  assert.match(replies[2], /3 services: Web Development, Social Media Marketing, Branding Kit/);
  assert.match(replies[2], /₹20,000 is shared/);
  const queue = state.session.state.serviceQueue;
  assert.deepEqual(queue.items.map((item) => item.id), ["social_media_marketing_organic", "branding"]);
  assert.ok(queue.items.every((item) => item.shared && item.total === 20000), "each kept service has its share of the 20k");
  assert.equal(state.session.draft.serviceKey, "website_uiux", "the first project is the website");
  assert.ok(Number(state.session.draft.budgetShare?.share) < 20000, "the website never gets the whole 20k");
});

test("one service typed on the service list still starts that one service", async () => {
  const { state } = await play([{ tap: "wa_new" }, "SEO"]);
  assert.equal(state.session.draft.serviceKey, "seo");
  assert.equal(state.session.state.serviceQueue, undefined);
});

test("'sell sarees online' is an online store, whatever is sold", () => {
  for (const text of ["I want to sell sarees online, 200 products", "sell my handmade jewellery online", "online saree bechna hai", "sarees online bechni hai", "selling online"]) {
    assert.ok(SELLS_ONLINE_RE.test(text), text);
  }
  for (const text of ["I want to sell more on Instagram", "we sell sarees in our shop", "website for my saree shop"]) {
    assert.ok(!SELLS_ONLINE_RE.test(text), text);
  }
  assert.equal(guessServiceFromText("I want to sell sarees online, 200 products", FALLBACK_SERVICES)?.id, "website_uiux");
  assert.deepEqual(requestedServiceKeys("I want to sell sarees online, 200 products"), ["store"]);
  assert.equal(pickRow({ rows: DEFAULT_PRICE_ROWS }, { service: "website", text: "I want to sell sarees online, 200 products" })?.id, "store_basic");
  assert.equal(pickRow({ rows: DEFAULT_PRICE_ROWS }, { text: "I want to sell sarees online" })?.id, "store_basic");
});

test("the saree chat gets the online store price, with the client's 200 products", async () => {
  const { replies } = await play(["I want to sell sarees online, 200 products", "Saree Sutra"]);
  assert.match(replies[0], /online store/i, "the range line is the store's");
  assert.doesNotMatch(replies[0], /Which service fits best/);
  assert.match(replies[1], /Shopify or WooCommerce online store/);
  assert.match(replies[1], /• 200 products/);
});

test("'I also need Instagram ads' at a waiting price starts its own quote and keeps the old one", async () => {
  const { replies, state } = await play(["I need a website for my bakery in Pune so people can see our menu. I want it live in 3 weeks.", "I also need Instagram ads"]);
  assert.match(replies[0], /Accept ₹/);
  assert.match(replies[1], /Your price for \*Web Development\* \(₹[\d,]+\) is saved/);
  assert.equal(state.session.draft.serviceKey, "paid_advertising_performance");
  assert.equal(state.session.state.savedQuotes?.length, 1, "the website quote is kept (its Accept still works)");
  assert.match(String(state.session.draft.seed || ""), /bakery/i, "the new quote keeps the business");
});

test("an added service needs an add-on word and a request word, and is never the current project's own service", () => {
  const id = (list) => list.map((service) => service.id);
  assert.deepEqual(id(addedServices("I also need Instagram ads", FALLBACK_SERVICES, "website_uiux")), ["paid_advertising_performance"]);
  assert.deepEqual(id(addedServices("instagram ads bhi chahiye", FALLBACK_SERVICES, "website_uiux")), ["paid_advertising_performance"]);
  assert.deepEqual(id(addedServices("I also need google ads and a logo", FALLBACK_SERVICES, "website_uiux")), ["paid_advertising_performance", "branding"]);
  assert.deepEqual(addedServices("I also want an Instagram feed on the website", FALLBACK_SERVICES, "website_uiux"), [], "a feature of the website");
  assert.deepEqual(addedServices("Is SEO also included?", FALLBACK_SERVICES, "website_uiux"), [], "a question");
  assert.deepEqual(addedServices("also add our Instagram link", FALLBACK_SERVICES, "website_uiux"), [], "no request word");
  assert.deepEqual(addedServices("I need Instagram ads", FALLBACK_SERVICES, "website_uiux"), [], "no add-on word (requestedNewService decides that one)");
  assert.deepEqual(addedServices("I also need an online store", FALLBACK_SERVICES, "website_uiux"), [], "the same service");
});

test("'What's included' says a count of the same kind of thing once (the client's own number stays)", () => {
  const cases = [
    ["Up to 20 products", "Payment gateway"],
    ["Upload of up to 20 items", "Payment gateway"],
    ["Product setup (up to 20)", "Payment gateway"],
    ["Products: up to 20", "Payment gateway"],
    ["Up to 20 SKUs", "Payment gateway"],
  ];
  for (const list of cases) assert.deepEqual(singleIncludes({ base: list, features: ["200 products"] }), ["200 products", "Payment gateway"], list[0]);
  // Other things with numbers stay.
  assert.deepEqual(singleIncludes({ base: ["Up to 5 pages", "Payment gateway with 2 options"], features: ["200 products"] }), ["200 products", "Up to 5 pages", "Payment gateway with 2 options"]);
  assert.deepEqual(tidyFeatures(["Less than 20 items", "200 products", "Payment gateway"]), ["200 products", "Payment gateway"]);
  assert.equal(countKind("Up to 20 items"), "product");
  assert.equal(countKind("5 pages"), "page");
  assert.ok(sameCountKind("200 products", "Product setup (up to 20)"));
  assert.ok(!sameCountKind("200 products", "Payment gateway with 2 options"));
});
