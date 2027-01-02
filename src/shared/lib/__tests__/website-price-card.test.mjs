// round 8 (W3): the website chat's price card (one price, Accept, then the proposal).
import test from "node:test";
import assert from "node:assert/strict";

import { hasPriceCardBefore, parseWebsitePriceCard } from "../website-price-card.js";

const CARD = [
  "Business website",
  "Your price: ₹21,000 + 18% GST",
  "",
  "What's included:",
  "- Photo gallery",
  "- Contact form",
  "",
  "Usual time: 2 to 3 weeks",
  "",
  "Tap Accept to get your proposal with this price.",
  "",
  "1. Accept ₹21,000",
  "2. Talk to a human",
].join("\n");

test("a price card message becomes blocks, Accept buttons and the human button", () => {
  const card = parseWebsitePriceCard(CARD);
  assert.deepEqual(card.accepts, [{ label: "Accept ₹21,000", amount: 21000 }]);
  assert.deepEqual(card.others, ["Talk to a human"]);
  assert.deepEqual(card.blocks, [
    { type: "text", text: "Business website\nYour price: ₹21,000 + 18% GST" },
    { type: "list", title: "What's included:", items: ["Photo gallery", "Contact form"] },
    { type: "text", text: "Usual time: 2 to 3 weeks" },
    { type: "text", text: "Tap Accept to get your proposal with this price." },
  ]);
});

test("a smaller start after a discount ask: two Accept buttons, the smaller one first", () => {
  const card = parseWebsitePriceCard("I understand. ₹21,000 includes a gallery.\r\n\r\n1. Accept ₹8,000\r\n2. Accept ₹21,000\r\n3. Talk to a human\r\n");
  assert.deepEqual(card.accepts.map((accept) => accept.amount), [8000, 21000]);
  assert.equal(card.blocks.length, 1);
});

test("other messages are not price cards: questions with options, proposals, empty text", () => {
  assert.equal(parseWebsitePriceCard("What's your budget?\n1. Under ₹25k\n2. ₹25k–50k"), null);
  assert.equal(parseWebsitePriceCard("Client Name: Asha\nBudget: INR 21,000"), null);
  assert.equal(parseWebsitePriceCard("1. Accept ₹21,000"), null, "a card always has its text");
  assert.equal(parseWebsitePriceCard(""), null);
  assert.equal(parseWebsitePriceCard(null), null);
});

test("a proposal after a price card is a price-first proposal", () => {
  const messages = [
    { role: "user", content: "Website for my bakery" },
    { role: "assistant", content: CARD },
    { role: "user", content: "Accept ₹21,000" },
    { role: "assistant", content: "Client Name: Asha\nBudget: INR 21,000" },
  ];
  assert.equal(hasPriceCardBefore(messages, 3), true);
  assert.equal(hasPriceCardBefore(messages, 1), false);
  assert.equal(hasPriceCardBefore([], 0), false);
});
