// Step 1 shows every service of the website (client "choose a service" page) in pages of 9 + "More
// services"; the new services get their own questions, inspiration where it fits, and Talk to an expert
// until the admin adds their price rows (then the normal two options).
import test from "node:test";
import assert from "node:assert/strict";

import { setupSales, startSales, rowIds, buttonIds, bodyOf } from "./flow-fakes.helper.mjs";
import { DEFAULT_PRICE_ROWS, GST_RATE } from "../constants.js";
import { extractFields } from "../understand.js";

const rowTitles = (entry) => (entry?.message?.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.title));

test("the service list: 3 pages (9 + More services, 9 + More services, last 2 + Something else) with the website names", async () => {
  const s = setupSales();
  let { out } = await startSales(s);
  const page1 = out.at(-1);
  assert.equal(rowIds(page1).length, 10);
  assert.equal(rowIds(page1).at(-1), "ws_svcp:1");
  assert.deepEqual(rowTitles(page1), [
    "Website Development", "App Development", "SEO Optimization", "Social Media Management", "Performance Marketing",
    "Branding Kit", "WhatsApp Chat Bot", "AI Automation", "Creative & Design", "More services",
  ]);

  ({ out } = await s.say("More services", "ws_svcp:1"));
  const page2 = out.at(-1);
  assert.match(bodyOf(page2), /more of our services/i);
  assert.equal(rowIds(page2).length, 10);
  assert.equal(rowIds(page2).at(-1), "ws_svcp:2");
  assert.deepEqual(rowTitles(page2), [
    "Software Development", "Lead Generation", "Video Services", "CGI Videos", "3D Modeling", "Influencer Marketing",
    "UGC Marketing", "Writing & Content", "Customer Support", "More services",
  ]);

  ({ out } = await s.say("More services", "ws_svcp:2"));
  const page3 = out.at(-1);
  assert.deepEqual(rowTitles(page3), ["CRM & ERP Solutions", "Voice Agent", "Something else"]);
  assert.ok(!rowIds(page3).some((id) => id.startsWith("ws_svcp")), "no More services on the last page");

  const services = [page1, page2, page3].flatMap(rowIds).filter((id) => id.startsWith("ws_svc:"));
  assert.equal(new Set(services).size, 21, "20 website services + Something else");
  assert.equal((await s.lead()).stage, "hello");
});

test("Hindi: the pages and More services are in Hindi", async () => {
  const s = setupSales();
  let { out } = await startSales(s, "नमस्ते");
  assert.ok(rowTitles(out.at(-1)).includes("वेबसाइट डेवलपमेंट"));
  assert.equal(rowTitles(out.at(-1)).at(-1), "और सर्विस");
  ({ out } = await s.say("", "ws_svcp:1"));
  assert.ok(rowTitles(out.at(-1)).includes("वीडियो सर्विस"));
});

test("a new service (Video Services) without price rows: questions and inspiration, then Talk to an expert + team alert", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svcp:1");
  let { out } = await s.say("", "ws_svc:video");
  assert.ok(rowIds(out.at(-1)).some((id) => id.startsWith("ws_biz:")), "next: the business list");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  ({ out } = await s.say("", "ws_ans:must_haves:0"));
  assert.ok(s.inspiration.calls.some((c) => c[0] === "find" && c[1].service === "video"), "inspiration for a video");
  ({ out } = await s.say("", "ws_style:1"));
  assert.ok(buttonIds(out.at(-1)).includes("ws_talk"), "Talk to an expert");
  assert.ok(s.handoff.calls.some((c) => c[0] === "alertTeam" && /custom price/i.test(c[1])), "the team is alerted");
  const lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["video"]);
  assert.ok(!["proposal", "paid"].includes(lead.stage), "no proposal or pay link without a price");
});

test("Lead Generation: no inspiration links (the look is not the point), straight on to the price step", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svcp:1");
  await s.say("", "ws_svc:lead_generation");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  const { out } = await s.say("", "ws_ans:must_haves:0");
  assert.ok(!s.inspiration.calls.some((c) => c[0] === "find"), "inspiration not searched");
  assert.ok(buttonIds(out.at(-1)).includes("ws_talk"));
  assert.equal((await s.lead()).brief.inspiration?.source, "not_needed");
});

test("once the admin adds a price row for a new service, it gets the normal two options", async () => {
  const rows = [...DEFAULT_PRICE_ROWS, { id: "video_ad", service: "video", scenario: "Ad or product video", low: 3000, high: 8000, unit: "one_time", time: "5 to 7 days" }];
  const s = setupSales({ settingsOverrides: { price_table: { gstRate: GST_RATE, rows } } });
  await s.say("hi");
  await s.say("", "ws_svcp:1");
  await s.say("", "ws_svc:video");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  const { out } = await s.say("", "ws_style:1");
  const ids = out.flatMap(buttonIds);
  assert.ok(ids.includes("ws_opt:basic") && ids.includes("ws_opt:recommended"), `options, got ${ids.join(", ")}`);
  const { basic, recommended } = (await s.lead()).options;
  assert.ok(basic.price >= 3000 && recommended.price <= 8000 && basic.price < recommended.price, "prices from the admin's row");
});

test("More services after a service was picked: the bot carries on from the current step", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svc:website");
  const { out } = await s.say("", "ws_svcp:1");
  assert.ok(rowIds(out.at(-1)).some((id) => id.startsWith("ws_biz:")), "still the business question");
});

test("typed requests find the new services (and the old ones still work)", () => {
  const services = (text) => extractFields(text).services || [];
  assert.deepEqual(services("I need a CGI video for my product"), ["cgi_video"]);
  assert.deepEqual(services("Need influencer marketing for my cafe"), ["influencer"]);
  assert.deepEqual(services("CRM software for my sales team"), ["crm_erp"]);
  assert.deepEqual(services("We want an AI voice bot to answer calls"), ["voice_agent"]);
  assert.deepEqual(services("Need UGC videos for Instagram"), ["ugc"]);
  assert.deepEqual(services("3D model of my product for printing"), ["modeling_3d"]);
  assert.deepEqual(services("Need posters and flyers for my gym"), ["creative_design"]);
  assert.deepEqual(services("I want to automate my follow-ups"), ["ai_automation"]);
  assert.deepEqual(services("Need more leads for my real estate business"), ["lead_generation"]);
  assert.deepEqual(services("customer support team for my store"), ["customer_support"]);
  assert.deepEqual(services("billing software for my shop"), ["software"]);
  assert.deepEqual(services("Need blog articles every month"), ["writing"]);
  assert.deepEqual(services("Need a video for my bakery"), ["video"]);
  // unchanged
  assert.deepEqual(services("Need a website for my cafe Brew Point in Delhi"), ["website"]);
  assert.deepEqual(services("Shopify store for my clothing brand"), ["store"]);
  assert.deepEqual(services("Instagram posts and reels for my salon"), ["social"]);
  assert.deepEqual(services("WhatsApp chatbot for orders"), ["chatbot"]);
  assert.deepEqual(services("Google ads for my clinic"), ["ads"]);
});
