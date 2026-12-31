// Round 6 (R2): the Test lab after the senior's live review of 31 Dec 2026.
//   1. Kickoff at payment: the WhatsApp Sales Bot's top 3 expert cards and "Let us choose for you", then the
//      first expert to accept joins the same chat.
//   2. Video → Final handover never finished: the expert's first cut link was asked for again and again.
//   3. Every run sells the sample project at the service's own price row time (website "2 to 3 weeks" → 21 days).
// Fakes and the in-memory world only: no database, no AI, no messages.
// Run from backend/: node --test src/modules/ai-pm/__tests__/round6-lab.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createVerifier } from "../verifier.js";
import { VERIFICATION } from "../constants.js";
import { runAiPmSimulation, sampleSoldTime } from "../brain/simulator.js";
import { evaluateLabRun } from "../brain/lab-checks.js";
import { resolveAiPmSettings } from "../brain/settings.js";
import { salesBotAfterPayment, expertCardBody, SAMPLE_EXPERT_CARDS } from "../brain/lab-sales-bot.js";
import { createAiPmTrainingRouter } from "../brain/admin-router.js";
import { getDefaultSops } from "../sop-library.js";

const quiet = { info() {}, warn() {}, error() {} };
const NOW = new Date("2027-01-04T06:00:00Z");
const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
const response = ({ status = 200, headers = {}, body = "" } = {}) => {
  const map = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { status, headers: { get: (key) => map.get(key.toLowerCase()) ?? null }, text: async () => body };
};
const fetchFrom = (routes) => async (url) => {
  const spec = routes[url];
  if (spec === undefined) throw new Error(`unexpected fetch ${url}`);
  return response(spec);
};
const html = (body) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body });
const verifierFor = (routes) => createVerifier({ fetchImpl: fetchFrom(routes), llm: null, logger: quiet, now: () => NOW, lookup: publicLookup });
const FILLER = "<p>The edit follows the agreed script with the bakery's colours, music and captions, ready for the client to watch and tell us what to change.</p>";

const rules = resolveAiPmSettings({});
const checksOf = (result, scenarioId, serviceKey) => evaluateLabRun(result, { scenarioId, serviceKey, rules });
const failedChecks = (result, scenarioId, serviceKey) => checksOf(result, scenarioId, serviceKey).filter((check) => !check.passed).map((check) => `${check.id}: ${check.detail}`);
const allMessages = (result) => result.steps.flatMap((step) => step.messages);
const videoSop = () => JSON.parse(JSON.stringify(getDefaultSops().find((sop) => sop.serviceKey === "video_services")));
const withSop = (sop) => ({ aiPmSop: { findMany: async () => [{ ...sop, id: "sop_db_video", active: true }] } });

// ------------------------------------------------------------------ 2. the first cut link

test("verifier: a task named with short words (\"Share first cut\", \"Final cut\") is checked by its own words", async () => {
  const page = (heading) => html(`<html><head><title>Bloom Bakery promo</title></head><body><h1>${heading}</h1>${FILLER}</body></html>`);
  const verify = verifierFor({
    "https://example.com/first": page("First cut"),
    "https://example.com/final": page("Final cut"),
    "https://example.com/other": page("Storyboard"),
  }).verify;
  for (const [title, url] of [["Share first cut", "https://example.com/first"], ["Final cut", "https://example.com/final"]]) {
    const result = await verify({ url, task: { title } });
    assert.equal(result.result, VERIFICATION.VERIFIED, `${title}: ${result.note}`);
  }
  const unrelated = await verify({ url: "https://example.com/other", task: { title: "Share first cut" } });
  assert.equal(unrelated.result, VERIFICATION.NOT_VERIFIED, "a page without the task's words is still not the work");
});

test("verifier: placeholder words that are the task's own name (\"coming soon teaser\") do not make the page a placeholder", async () => {
  const verify = verifierFor({
    "https://example.com/teaser": html(`<html><head><title>Edit the coming soon teaser</title></head><body><h1>Edit the coming soon teaser</h1>${FILLER}</body></html>`),
    "https://example.com/soon": html(`<html><head><title>Bloom Bakery</title></head><body><h1>Coming soon</h1>${FILLER}</body></html>`),
  }).verify;
  const task = { title: "Edit the coming soon teaser" };
  assert.equal((await verify({ url: "https://example.com/teaser", task })).result, VERIFICATION.VERIFIED);
  assert.equal((await verify({ url: "https://example.com/soon", task })).result, VERIFICATION.NOT_VERIFIED, "a real coming soon page still is");
});

test("verifier: a video page that opens is the work; a private or removed one is not", async () => {
  const youtube = `<html><head><title>Bloom Bakery promo - first cut - YouTube</title></head><body><a>Sign in</a><div id="player"></div></body></html>`;
  const routes = {
    "https://www.youtube.com/watch?v=abc123": html(youtube),
    "https://youtu.be/abc123": { status: 301, headers: { location: "https://www.youtube.com/watch?v=abc123" } },
    "https://vimeo.com/111": html("<html><head><title>Vimeo</title></head><body>Sorry, this video is private. Log in</body></html>"),
    "https://www.youtube.com/watch?v=gone": html("<html><head><title>YouTube</title></head><body>Video unavailable. This video has been removed by the uploader.</body></html>"),
    "https://cdn.example.com/first-cut.mp4": { status: 200, headers: { "content-type": "video/mp4" }, body: "" },
  };
  const verify = verifierFor(routes).verify;
  const task = { title: "Share first cut" };
  const watch = await verify({ url: "https://www.youtube.com/watch?v=abc123", task });
  assert.equal(watch.result, VERIFICATION.VERIFIED, watch.note);
  assert.match(watch.note, /YouTube.*client checks it/);
  assert.equal((await verify({ url: "https://youtu.be/abc123", task })).result, VERIFICATION.VERIFIED, "a short link moves to the video");
  assert.equal((await verify({ url: "https://vimeo.com/111", task })).result, VERIFICATION.NOT_VERIFIED, "private video");
  assert.equal((await verify({ url: "https://www.youtube.com/watch?v=gone", task })).result, VERIFICATION.NOT_VERIFIED, "removed video");
  const file = await verify({ url: "https://cdn.example.com/first-cut.mp4", task });
  assert.equal(file.result, VERIFICATION.VERIFIED, "a link straight to the video file");
  assert.match(file.note, /video file/);
});

test("verifier: a shared file page that opens without a sign-in is the work; an expired one is not; a sign-in still goes to a person", async () => {
  const files = Array.from({ length: 12 }, (_, i) => `<li>bloom-promo-first-cut-version-${i + 1}.mp4 - 48 MB - shared by the editor</li>`).join("");
  const verify = verifierFor({
    "https://drive.google.com/drive/folders/abc": html(`<html><head><title>Bloom promo - Google Drive</title></head><body><h1>Bloom promo</h1><ul>${files}</ul></body></html>`),
    "https://drive.google.com/file/d/abc/view": html("<html><head><title>bloom-first-cut.mp4 - Google Drive</title></head><body>bloom-first-cut.mp4 Download Open with</body></html>"),
    "https://wetransfer.com/downloads/xyz": html("<html><head><title>WeTransfer</title></head><body>This transfer has expired and is no longer available to download.</body></html>"),
    "https://www.dropbox.com/s/abc/file": html("<html><body>Sign in to Dropbox</body></html>"),
  }).verify;
  const task = { title: "Share first cut" };
  const folder = await verify({ url: "https://drive.google.com/drive/folders/abc", task });
  assert.equal(folder.result, VERIFICATION.VERIFIED, folder.note);
  assert.match(folder.note, /Google Drive.*client checks it/);
  // A file page with almost no text may be a sign-in in disguise: a person checks it, as before (never asked again).
  assert.equal((await verify({ url: "https://drive.google.com/file/d/abc/view", task })).result, VERIFICATION.COULD_NOT_OPEN);
  assert.equal((await verify({ url: "https://wetransfer.com/downloads/xyz", task })).result, VERIFICATION.NOT_VERIFIED);
  assert.equal((await verify({ url: "https://www.dropbox.com/s/abc/file", task })).result, VERIFICATION.COULD_NOT_OPEN);
});

test("Video → Final handover finishes when the SOP names a step \"Share first cut\" (it asked for the link again before)", async () => {
  const sop = videoSop();
  sop.phases[1].steps[1].title = "Share first cut";
  sop.phases[2].steps.at(-1).title = "Final cut";
  const result = await runAiPmSimulation({ scenarioId: "final-handover", serviceKey: "video_services", prisma: withSop(sop) });
  assert.deepEqual(failedChecks(result, "final-handover", "video_services"), []);
  assert.ok(!allMessages(result).some((message) => message.kind === "ASK_LINK"), "the link is never asked for again");
  assert.ok(allMessages(result).some((message) => message.to === "CLIENT" && message.kind === "HANDOVER"));
});

test("Final handover finishes for a part with more tasks than one morning list, and for an SOP with 3 or 2 parts", async () => {
  const long = videoSop();
  long.phases[1].steps.push({ id: "vsx1", title: "Add captions to the edit", doneDefinition: "Captions added", typicalDays: 1 }, { id: "vsx2", title: "Prepare thumbnail options", doneDefinition: "Thumbnails ready", typicalDays: 1 });
  const three = videoSop();
  three.phases = three.phases.slice(0, 3);
  const two = videoSop(); // both 40% payments fall due after part 2: the script pays both
  two.phases = two.phases.slice(0, 2);
  for (const sop of [long, three, two]) {
    const result = await runAiPmSimulation({ scenarioId: "final-handover", serviceKey: "video_services", prisma: withSop(sop) });
    assert.deepEqual(failedChecks(result, "final-handover", "video_services"), [], `${sop.phases.length} parts`);
  }
});

// ------------------------------------------------------------------ 3. the sold time

test("sold time: the service's own price row (website 21 days, branding 7, monthly 30); no row → 6 weeks", () => {
  const website = sampleSoldTime({ serviceKey: "website", name: "Website" }, { project: { title: "Bloom Bakery website" } });
  assert.deepEqual([website.text, website.days, website.from, website.rowId], ["2 to 3 weeks", 21, "price_table", "web_business"]);
  assert.equal(website.snapshot.text, "2 to 3 weeks", "kept with the proposal like a WhatsApp sale");
  assert.equal(sampleSoldTime({ serviceKey: "branding", name: "Branding" }, { project: { title: "Bloom Bakery logo" } }).days, 7);
  const social = sampleSoldTime({ serviceKey: "social_media", name: "Social Media" }, { project: { title: "Bloom Bakery social media" } });
  assert.deepEqual([social.days, social.unit], [30, "month"]);
  const video = sampleSoldTime({ serviceKey: "video_services", name: "Video Services" }, { project: { title: "Bloom Bakery video" } });
  assert.deepEqual([video.days, video.from, video.snapshot], [42, "default", null]);
  assert.equal(sampleSoldTime({ serviceKey: "website" }, { soldTimeline: "10 days" }).days, 10, "an older caller's text still wins");
});

const VIDEO_TABLE = { gstRate: 0.18, linked: true, rows: [{ id: "vid_short", service: "video", serviceSlug: "video_services", scenario: "Short promo video", low: 5000, high: 15000, time: "5 to 7 days" }] };

test("Kickoff at payment: a website plan ends within 3 weeks, and plan_fits reads the same sold time", async () => {
  const result = await runAiPmSimulation({ scenarioId: "kickoff-at-payment", serviceKey: "website" });
  assert.deepEqual(result.soldTime, { text: "2 to 3 weeks", days: 21, unit: "one_time", from: "price_table", rowId: "web_business" });
  const days = (Date.parse(result.plan.endDate) - Date.parse(result.plan.startDate)) / 86400000;
  assert.ok(days <= 21.5, `plan runs ${days} days`);
  const fits = checksOf(result, "kickoff-at-payment", "website").find((check) => check.id === "plan_fits");
  assert.equal(fits.passed, true, fits.detail);
  assert.match(fits.label, /21 days, sold as "2 to 3 weeks"/);
});

test("a video run uses the admin's price row (\"5 to 7 days\") from getPriceTable", async () => {
  for (const scenarioId of ["kickoff-at-payment", "final-handover"]) {
    const result = await runAiPmSimulation({ scenarioId, serviceKey: "video_services", getPriceTable: async () => VIDEO_TABLE });
    assert.equal(result.soldTime.days, 7, scenarioId);
    assert.equal(result.soldTime.rowId, "vid_short");
    assert.ok(Date.parse(result.plan.endDate) - Date.parse(result.plan.startDate) <= 7.5 * 86400000, scenarioId);
    assert.deepEqual(failedChecks(result, scenarioId, "video_services"), [], scenarioId);
  }
  const broken = await runAiPmSimulation({ scenarioId: "first-day", serviceKey: "website", getPriceTable: async () => Promise.reject(new Error("db down")) });
  assert.equal(broken.soldTime.days, 21, "the built-in rows when the table cannot be read");
  assert.ok(broken.warnings.some((warning) => /price table could not be read/.test(warning)));
});

test("plan_fits: uses the run's sold time; allows one working day per part when a row is shorter than the parts", () => {
  const step = { messages: [], escalations: [], reads: [], awaiting: [] };
  const run = (soldTime, endDate, phases = []) => ({ project: { serviceKey: "video_services", phases }, warnings: [], steps: [step], soldTime, plan: { startDate: "2027-01-04T04:30:00Z", endDate } });
  const fits = (result) => evaluateLabRun(result, { scenarioId: "first-day" }).find((check) => check.id === "plan_fits");
  assert.equal(fits(run({ text: "5 to 7 days", days: 7 }, "2027-01-11T12:30:00Z")).passed, true);
  assert.equal(fits(run({ text: "5 to 7 days", days: 7 }, "2027-01-12T12:30:00Z")).passed, false);
  const fourParts = [{}, {}, {}, {}];
  const floor = fits(run({ text: "Same or next day", days: 1 }, "2027-01-08T12:30:00Z", fourParts));
  assert.equal(floor.passed, true, floor.detail);
  assert.match(floor.label, /one working day for each of the 4 parts \(4 days\)/);
  assert.equal(fits(run({ text: "Same or next day", days: 1 }, "2027-01-09T12:30:00Z", fourParts)).passed, false);
});

// ------------------------------------------------------------------ 1. the expert cards after the payment

test("Kickoff at payment: the client sees 3 expert cards and \"Let us choose for you\"; the first expert to accept joins the same chat", async () => {
  const result = await runAiPmSimulation({ scenarioId: "kickoff-at-payment", serviceKey: "website" });
  assert.deepEqual(failedChecks(result, "kickoff-at-payment", "website"), []);
  const pay = result.steps[0].messages;
  assert.equal(pay[0].kind, "SALES_PAID");
  const cards = pay.filter((message) => message.kind === "EXPERT_CARD");
  assert.equal(cards.length, 3);
  assert.ok(cards.every((card) => card.to === "CLIENT" && card.from === "sales_bot" && card.buttons[0] === "Send request"));
  assert.match(cards[0].body, /^\*Arjun Mehta\*/);
  const footer = pay.find((message) => message.kind === "EXPERT_CHOICE");
  assert.match(footer.body, /\*Let us choose for you\*/);
  assert.match(footer.body, /12 hours/);
  assert.deepEqual(footer.buttons, ["Let us choose", "Talk to a human"]);
  for (const message of pay) assert.doesNotMatch(message.body, /We are confirming the right expert/, message.kind);
  assert.match(pay.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT").body, /Let us choose/);
  assert.ok(result.steps[0].changes.some((line) => /top 3 expert cards/.test(line)));

  const hire = result.steps.find((step) => /accepts first and joins the same chat/.test(step.label));
  assert.ok(hire, result.steps.map((step) => step.label).join(" | "));
  assert.ok(hire.changes.some((line) => /joins the same project chat/.test(line)));
  assert.match(hire.messages.find((message) => message.to === "CLIENT" && message.kind === "EXPERT_NOTICE").body, /has joined this chat/);
  assert.ok(hire.messages.some((message) => message.to === "FREELANCER" && message.kind === "KICKOFF"));
});

test("the Sales Bot's cards use Bot Control texts and the Rules (card fields, hours before we choose)", async () => {
  const botTexts = (key) => (key === "sales.experts_choose" ? "Pick the experts you like below." : key);
  const result = await runAiPmSimulation({ scenarioId: "kickoff-at-payment", serviceKey: "website", getBotTexts: async () => botTexts });
  assert.match(result.steps[0].messages.find((message) => message.kind === "EXPERT_CHOICE").body, /^Pick the experts you like below\./);

  const noWait = salesBotAfterPayment({ rules: { autoChooseHours: 0, expertCardFields: ["HEADLINE"] } });
  assert.doesNotMatch(noWait.footer.body, /hours/);
  assert.deepEqual(noWait.footer.textKeys.includes("sales.experts_choose_wait"), false);
  assert.equal(noWait.cards[0].body, `*${SAMPLE_EXPERT_CARDS[0].name}*\n${SAMPLE_EXPERT_CARDS[0].headline}`);
  const card = expertCardBody(SAMPLE_EXPERT_CARDS[2]);
  assert.match(card, /New/);
  assert.match(card, /1 project done/);
  assert.doesNotMatch(JSON.stringify(SAMPLE_EXPERT_CARDS), /@|\+91|\d{10}/, "sample experts carry no contact details");
});

test("routes: a Test lab run reads the price table (Sales Bot settings) and the Bot Control texts, read only", async () => {
  const table = { gstRate: 0.18, rows: [{ id: "web_business", service: "website", scenario: "Business website", low: 10000, high: 25000, openEnded: false, unit: "one_time", time: "3 weeks" }] };
  const writes = [];
  const prisma = {
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (where.key === "price_table" ? { key: "price_table", value: table } : null),
      upsert: async (args) => (writes.push(args), null),
    },
  };
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use(
    createAiPmTrainingRouter({
      getStore: async () => null,
      getPrisma: async () => prisma,
      getLlm: async () => null,
      getBotTexts: async () => null,
      simulate: async (options) => (calls.push(options), { project: { serviceKey: "website" }, steps: [], warnings: [] }),
      loadHandling: async () => null,
      auth: [(req, _res, next) => ((req.user = { id: "admin1" }), next())],
      logger: quiet,
    })
  );
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/simulate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenarioId: "kickoff-at-payment", serviceKey: "website" }) });
    assert.equal(res.status, 200);
    assert.equal(calls[0].soldTimeline, undefined);
    const read = await calls[0].getPriceTable();
    assert.equal(read.rows[0].time, "3 weeks", "the admin's own row, not the built-in one");
    assert.equal(await calls[0].getBotTexts(), null);
    assert.deepEqual(writes, []);
  } finally {
    server.close();
  }
});
