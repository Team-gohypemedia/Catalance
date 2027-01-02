// round 8 (W3): the website chat (Cata) follows the WhatsApp rule: one price, Accept, then the proposal.
import test from "node:test";
import assert from "node:assert/strict";

import {
  PRICE_FIRST_STATE_KEY,
  WEBSITE_QUOTE_STATE_KEY,
  acceptQuote,
  acceptLabel,
  buildPriceCard,
  classifyPriceReply,
  clientLanguageOf,
  isDiscountAsk,
  isPriceFirstSession,
  platformQuestionCard,
  priceHighReply,
  proposalPriceLock,
  websiteQuoteFor,
  websiteQuoteOf,
  withoutPriceWords,
} from "../website-chat-price.js";
import { DEFAULT_PRICE_TABLE, priceFor } from "../../modules/whatsapp-agent/pricing-answers.js";
import { chooseQuote } from "../../modules/whatsapp-agent/quote.js";
import { rowPrices } from "../../modules/whatsapp-agent/sales/pricing.js";
import { createTexts } from "../../modules/whatsapp-agent/brain/messages.js";

const t = createTexts({}, "en");
const WEBSITE = { serviceSlug: "website_uiux", serviceName: "Website Development" };
const BRIEF = ["Business website for my bakery with a photo gallery and a contact form"];

const quoteOf = (options = {}) => websiteQuoteFor({ table: DEFAULT_PRICE_TABLE, ...WEBSITE, texts: BRIEF, ...options })?.quote;

test("the website price is the WhatsApp bot's price: the row's Recommended price, one amount, plus GST", () => {
  const quote = quoteOf();
  assert.ok(quote, "a website has a price row");
  const text = BRIEF.join("\n");
  const price = priceFor(DEFAULT_PRICE_TABLE, { serviceId: "website_uiux", text });
  const same = chooseQuote({ table: DEFAULT_PRICE_TABLE, row: price.row, budget: null, texts: [text] });
  assert.equal(quote.amount, same.amount);
  assert.equal(quote.rowId, same.rowId);
  assert.equal(quote.amount, rowPrices(price.row).recommended);
  assert.equal(quote.scope, "recommended");
  assert.equal(quote.gstRate, 0.18);
  assert.equal(quote.status, "shown");
  assert.ok(quote.includes.length > 0 && quote.includes.length <= 8);
});

test("a budget fits the price with the same helper (Basic or a smaller row when it is lower)", () => {
  const full = quoteOf();
  const lower = quoteOf({ budget: full.amount - 3000 });
  assert.ok(lower.amount <= full.amount - 3000, "never above the client's budget inside the row");
  assert.equal(lower.reason, "budget");
  const tiny = quoteOf({ budget: 1000 });
  assert.equal(tiny.budgetLow, true, "below every row: the lowest price with the polite line");
  assert.ok(tiny.amount > 1000);
  const said = websiteQuoteFor({ table: DEFAULT_PRICE_TABLE, ...WEBSITE, texts: [...BRIEF, "my budget is 12000"] }).quote;
  assert.ok(said.amount <= 12000, "a budget the client wrote counts too");
});

test("an app whose phones were never named asks Android, iPhone or both first; a named phone is priced", () => {
  const app = { table: DEFAULT_PRICE_TABLE, serviceSlug: "app_development", serviceName: "App Development" };
  assert.deepEqual(websiteQuoteFor({ ...app, texts: ["A delivery app for my restaurant"] }), { askPlatform: true });
  const android = websiteQuoteFor({ ...app, texts: ["A delivery app for my restaurant"], platform: "android" }).quote;
  const both = websiteQuoteFor({ ...app, texts: ["A delivery app for Android and iPhone"] }).quote;
  assert.ok(android.amount > 0 && both.amount > 0);
  assert.equal(both.platform, "both");
  assert.ok(both.amount >= android.amount);
  const card = platformQuestionCard(t);
  assert.match(card, /1\. Android\n2\. iPhone\n3\. Both$/);
});

test("no price row for the work: no card (the proposal is written as before)", () => {
  const linked = { rows: DEFAULT_PRICE_TABLE.rows.map((row) => ({ ...row, serviceSlug: "website_uiux" })), linked: true, gstRate: 0.18 };
  assert.equal(websiteQuoteFor({ table: linked, serviceSlug: "interior_design", texts: ["Interior design for my flat"] }), null);
});

test("the card: one price with GST, what's included, the Accept button and Talk to a human; never a range or WhatsApp marks", () => {
  const quote = quoteOf();
  const card = buildPriceCard({ quote, t });
  const price = `₹${quote.amount.toLocaleString("en-IN")}`;
  assert.match(card, new RegExp(`Your price: ${price} \\+ 18% GST`));
  assert.match(card, /What's included:\n- /);
  assert.match(card, /Tap Accept to get your proposal with this price\./);
  assert.ok(card.endsWith(`1. ${acceptLabel(quote.amount)}\n2. Talk to a human`), card);
  assert.doesNotMatch(card, /\*/);
  assert.doesNotMatch(card, /₹[\d,]+ to ₹/);
  assert.equal((card.match(/₹[\d,]+/g) || []).filter((amount) => amount !== price).length, 0, "only the one price on the card");
});

test("the client's reply at the card: Accept, an older Accept, a person, a discount ask, a question", () => {
  const quote = { ...quoteOf(), smaller: { amount: 7000 } };
  assert.deepEqual(classifyPriceReply(acceptLabel(quote.amount), { quote }), { kind: "accept", amount: quote.amount, picked: "main" });
  assert.deepEqual(classifyPriceReply("Accept ₹7,000", { quote }), { kind: "accept", amount: 7000, picked: "smaller" });
  assert.deepEqual(classifyPriceReply("Accept ₹99,999", { quote }), { kind: "stale" });
  assert.deepEqual(classifyPriceReply("Accept ₹3,000", { quote }), { kind: "price_high" }, "a lower figure of their own is a discount ask");
  assert.equal(classifyPriceReply("yes", { quote }).kind, "accept");
  assert.equal(classifyPriceReply("haan theek hai", { quote }).kind, "accept");
  assert.equal(classifyPriceReply("Ok, go ahead!", { quote }).kind, "accept");
  assert.equal(classifyPriceReply("ok but can you add a blog?", { quote }).kind, "question", "only a short yes on its own accepts");
  assert.equal(classifyPriceReply("no", { quote }).kind, "question");
  assert.equal(classifyPriceReply("Talk to a human", { quote, humanLabel: t("other.btn_talk_team") }).kind, "human");
  assert.equal(classifyPriceReply("too expensive", { quote }).kind, "price_high");
  assert.equal(classifyPriceReply("any discount?", { quote }).kind, "price_high");
  assert.equal(classifyPriceReply("can you do it for 5000?", { quote }).kind, "price_high");
  assert.equal(classifyPriceReply("thoda kam karo", { quote }).kind, "price_high");
  assert.equal(classifyPriceReply("How long will it take?", { quote }).kind, "question");
  assert.equal(classifyPriceReply("Will you add my logo?", { quote }).kind, "question");
  assert.equal(isDiscountAsk("can you do it for 5000?", quote.amount), true);
  assert.equal(isDiscountAsk("what is included?", quote.amount), false);
  assert.deepEqual(classifyPriceReply("my budget is 15000", { quote }), { kind: "budget", budget: 15000 }, "a stated budget prices the work again");
});

test("a discount ask keeps the card and its Accept, with a smaller Basic start once, then 'already our best price'", () => {
  const quote = quoteOf();
  const first = priceHighReply({ quote, table: DEFAULT_PRICE_TABLE, t });
  assert.equal(first.quote.highShown, true);
  assert.ok(first.quote.smaller && first.quote.smaller.amount < quote.amount, "a smaller start that costs less");
  assert.ok(first.content.includes(`1. ${acceptLabel(first.quote.smaller.amount)}\n2. ${acceptLabel(quote.amount)}\n3. Talk to a human`), first.content);
  assert.equal(first.quote.amount, quote.amount, "the price itself never changes");
  const again = priceHighReply({ quote: first.quote, table: DEFAULT_PRICE_TABLE, t });
  assert.match(again.content, /already our best price/);
  assert.ok(again.content.includes(acceptLabel(quote.amount)), "the card and its Accept stay");
  assert.equal(classifyPriceReply(acceptLabel(first.quote.smaller.amount), { quote: first.quote }).picked, "smaller");
});

test("Accept: the proposal carries the card's price and nothing else", () => {
  const quote = quoteOf();
  assert.equal(proposalPriceLock(quote), null, "not before Accept");
  const accepted = acceptQuote(quote, { picked: "main", now: () => "2027-01-02T10:00:00.000Z" });
  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.acceptedAt, "2027-01-02T10:00:00.000Z");
  const lock = proposalPriceLock(accepted);
  assert.equal(lock.amount, quote.amount);
  assert.equal(lock.budgetText, `INR ${quote.amount.toLocaleString("en-IN")}`);
  assert.equal(lock.answerText, `₹${quote.amount.toLocaleString("en-IN")}`);
  assert.match(lock.instruction, /Never write another price, a price range, a discount/);
  const smaller = acceptQuote({ ...quote, smaller: { amount: 6000, rowId: "web_landing", scope: "basic", unit: "one_time", scenario: "Landing page", time: "5 days", includes: [] } }, { picked: "smaller" });
  assert.equal(smaller.amount, 6000);
  assert.equal(smaller.smaller, undefined);
  assert.equal(proposalPriceLock(smaller).budgetText, "INR 6,000");
  assert.equal(proposalPriceLock({ ...accepted, amount: 9000, unit: "month" }).budgetText, "INR 9,000 per month");
});

test("an answer at the card never names an amount", () => {
  assert.equal(withoutPriceWords("It usually takes 2 to 3 weeks. We can do it for ₹8,000."), "It usually takes 2 to 3 weeks.");
  assert.equal(withoutPriceWords("Yes, the *logo* is included. A 10% discount is possible."), "Yes, the logo is included.");
  assert.equal(withoutPriceWords("Only 15k!"), "");
});

test("only chats started by the new website chat are price-first; the card state lives in uiState", () => {
  assert.equal(isPriceFirstSession({ uiState: { [PRICE_FIRST_STATE_KEY]: true } }), true);
  assert.equal(isPriceFirstSession({ uiState: { cataStyle: true } }), false);
  assert.equal(isPriceFirstSession(null), false);
  assert.deepEqual(websiteQuoteOf({ uiState: { [WEBSITE_QUOTE_STATE_KEY]: { status: "shown", amount: 1 } } }), { status: "shown", amount: 1 });
  assert.equal(websiteQuoteOf({ uiState: { [WEBSITE_QUOTE_STATE_KEY]: "x" } }), null);
  assert.equal(clientLanguageOf(["mujhe ek website chahiye, kitna lagega"]), "hinglish");
  assert.equal(clientLanguageOf(["मुझे वेबसाइट चाहिए"]), "hi");
  assert.equal(clientLanguageOf(["I need a website"]), "en");
});

test("Hinglish and Hindi cards use the Bot Control translations", () => {
  const quote = quoteOf();
  assert.match(buildPriceCard({ quote, t: createTexts({}, "hinglish"), lang: "hinglish" }), /Aapki keemat: ₹[\d,]+ \+ 18% GST/);
  assert.match(buildPriceCard({ quote, t: createTexts({}, "hi"), lang: "hi" }), /आपकी कीमत: ₹[\d,]+ \+ 18% GST/);
  assert.match(buildPriceCard({ quote, t: createTexts({ "quote.web_accept_note": "Press Accept." }, "en") }), /Press Accept\./);
});
