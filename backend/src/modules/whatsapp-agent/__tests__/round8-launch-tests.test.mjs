// Round 8 (lead): the senior's launch tests (2 Jan list 3.10) run with every change: existing client
// complaint, three services with one budget, "for 30000" budget, discount after the price, question after
// the price, international client, expert who writes as a client. Each one is played through the REAL bot in
// the preview sandbox (no AI: the deterministic path), the same way Admin → Bot Control → Saved tests runs it.

import test from "node:test";
import assert from "node:assert/strict";

import { TEST_EXPECT_IDS, validateTests } from "../brain/content.js";
import { EXPECT_CHECKS, launchTests, runTestChat, starterTests } from "../brain/test-chats.js";
import { budgetFromText } from "../quote.js";

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
  { id: "branding", name: "Branding Kit" },
  { id: "seo", name: "SEO" },
];
const base = { listServices: async () => SERVICES.map((service) => ({ ...service })), getServiceFlow: async () => null, parseBudget: async () => null };

const play = async (entry) => {
  const args = { test: entry, content: null, basePlatform: base, getChangeRounds: async () => 3, getInternational: async () => ({}), budgetMs: 120000 };
  let out = await runTestChat(args);
  while (!out.done) out = await runTestChat({ ...args, resume: out.resume });
  return out.result;
};

test("the 7 launch tests are valid saved tests, and the starters include them", () => {
  const launch = launchTests();
  assert.equal(launch.length, 7);
  const { value, errors } = validateTests(launch);
  assert.deepEqual(errors, []);
  assert.equal(value.length, 7);
  assert.deepEqual(value.map((entry) => entry.id), launch.map((entry) => entry.id), "ids are kept");
  const discount = value.find((entry) => entry.id === "launch_discount_after_price");
  assert.equal(discount.afterPrice, "Can you do it for 10000?");
  assert.deepEqual(discount.expect, ["price_kept", "smaller_or_human"]);
  const ids = starterTests().map((entry) => entry.id);
  for (const entry of launch) assert.ok(ids.includes(entry.id), `${entry.id} is a starter`);
  assert.deepEqual(EXPECT_CHECKS.map((check) => check.id), [...TEST_EXPECT_IDS]);
});

test("a saved test keeps only known extra checks and a short after-price message", () => {
  const { value } = validateTests([
    { name: "x", serviceId: "website_uiux", steps: [{ type: "text", text: "hi" }], afterPrice: "  Can you do it\nfor less?  ", expect: ["price_kept", "nope", "price_kept"] },
  ]);
  assert.equal(value[0].afterPrice, "Can you do it for less?");
  assert.deepEqual(value[0].expect, ["price_kept"]);
});

test("a budget at the end of a sentence is read (for 30000.)", () => {
  assert.equal(budgetFromText("I need a 3D website for my studio in Pune for 30000. Need it in a month."), 30000);
  assert.equal(budgetFromText("for 30000"), 30000);
  assert.equal(budgetFromText("website with 5 pages. Need it in a month."), null);
  assert.equal(budgetFromText("around 2.5 lakh."), 250000);
});

for (const entry of launchTests()) {
  test(`launch test passes in the preview: ${entry.name}`, async () => {
    const result = await play(entry);
    const failed = result.checks.filter((check) => !check.passed).map((check) => `${check.id}: ${check.detail}`);
    assert.deepEqual(failed, [], `${entry.name}\n${result.transcript.map((line) => `${line.from}: ${String(line.text || "").replace(/\s+/g, " ").slice(0, 140)}`).join("\n")}`);
    for (const id of entry.expect || []) assert.ok(result.checks.some((check) => check.id === id), `${id} was checked`);
  });
}
