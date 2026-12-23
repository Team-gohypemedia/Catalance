// Shared foundation of the sales flow: lead store (memory), JSON helper, constants.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeadStore, mergeBrief } from "../lead-store.js";
import { askJson, parseJsonObject } from "../llm-json.js";
import {
  BTN, BUSINESSES, COVERAGE, DEFAULT_PRICE_ROWS, FORBIDDEN_TOPICS, SERVICES, SERVICE_KEYS, TOPIC_HINTS,
  buttonId, parseSalesButtonId, proposalPagePath,
} from "../constants.js";

test("lead store: ensure is idempotent per phone (digits only) and never overwrites", async () => {
  const store = createMemoryLeadStore();
  const first = await store.ensure("+91 98765-43210", { displayName: "Priya", ctwaClid: "clid1" });
  const again = await store.ensure("919876543210", { displayName: "Other", ctwaClid: "clid2" });
  assert.equal(first.id, again.id);
  assert.equal(again.displayName, "Priya");
  assert.equal(again.ctwaClid, "clid1");
  assert.equal(again.stage, "hello");
  assert.equal(again.language, "en");
});

test("lead store: update merges the brief deeply, replaceBrief replaces it", async () => {
  const store = createMemoryLeadStore();
  const lead = await store.ensure("919800000001");
  await store.update(lead.id, { brief: { services: ["website"], topics: { goal: { a: "orders" } } } });
  const updated = await store.update(lead.id, { stage: "understand", brief: { topics: { look: { a: "modern" } }, services: ["store"] } });
  assert.deepEqual(updated.brief.topics, { goal: { a: "orders" }, look: { a: "modern" } });
  assert.deepEqual(updated.brief.services, ["store"]); // arrays are replaced
  assert.equal(updated.stage, "understand");
  const replaced = await store.replaceBrief(lead.id, { services: ["logo"] });
  assert.deepEqual(replaced.brief, { services: ["logo"] });
});

test("lead store: returned objects are copies (no shared mutation)", async () => {
  const store = createMemoryLeadStore();
  const lead = await store.ensure("919800000002", { brief: { services: ["seo"] } });
  lead.brief.services.push("ads");
  const fresh = await store.getById(lead.id);
  assert.deepEqual(fresh.brief.services, ["seo"]);
});

test("lead store: events, getByProjectId", async () => {
  let clock = 1_000_000;
  const store = createMemoryLeadStore({ now: () => clock });
  const lead = await store.ensure("919800000003");
  await store.update(lead.id, { projectId: "proj_1" });
  assert.equal((await store.getByProjectId("proj_1")).id, lead.id);
  assert.equal(await store.getByProjectId("nope"), null);
  await store.addEvent(lead.id, "talk_to_expert", { reason: "typed" });
  clock += 20 * 60 * 1000;
  assert.equal(await store.hasEvent(lead.id, "talk_to_expert"), true);
  assert.equal(await store.hasEvent(lead.id, "talk_to_expert", { sinceMs: 10 * 60 * 1000 }), false);
  assert.equal((await store.listEvents(lead.id, { type: "talk_to_expert" })).length, 1);
});

test("mergeBrief ignores undefined and non-objects", () => {
  assert.deepEqual(mergeBrief({ a: 1 }, { a: undefined, b: 2 }), { a: 1, b: 2 });
  assert.deepEqual(mergeBrief(null, { b: 2 }), { b: 2 });
  assert.deepEqual(mergeBrief({ a: { x: 1 } }, "nope"), { a: { x: 1 } });
});

test("parseJsonObject handles fences, prose and garbage", () => {
  assert.deepEqual(parseJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonObject('Sure! {"ok":true} hope it helps'), { ok: true });
  assert.equal(parseJsonObject("no json"), null);
  assert.equal(parseJsonObject("[1,2]"), null);
  assert.equal(parseJsonObject("{broken"), null);
});

test("askJson: null without llm, parses the reply, never throws", async () => {
  assert.equal(await askJson(null, { system: "x", user: "y" }), null);
  let seen = null;
  const llm = { complete: async (args) => ((seen = args), { content: '{"intent":"price"}' }) };
  assert.deepEqual(await askJson(llm, { system: "s", user: { a: 1 }, model: "m" }), { intent: "price" });
  assert.equal(seen.responseFormat.type, "json_object");
  assert.equal(seen.model, "m");
  const searching = { complete: async (args) => ((seen = args), { content: "{}" }) };
  await askJson(searching, { system: "s", user: "u", plugins: [{ id: "web" }] });
  assert.equal(seen.responseFormat, null); // web-search models: no json_object
  const failing = { complete: async () => { throw new Error("timeout"); } };
  assert.equal(await askJson(failing, { system: "s", user: "u", logger: { warn() {} } }), null);
});

test("constants: services, businesses, coverage and button ids are consistent", () => {
  assert.equal(SERVICES.length, 9); // step 1 list
  assert.equal(BUSINESSES.length, 10); // step 2 list (WhatsApp list max 10 rows)
  for (const item of [...SERVICES, ...BUSINESSES]) assert.ok(item.title.length <= 24, item.title);
  for (const key of SERVICE_KEYS) assert.ok(COVERAGE[key], `coverage for ${key}`);
  for (const topics of Object.values(COVERAGE)) {
    for (const topic of topics) {
      assert.ok(TOPIC_HINTS[topic], `hint for ${topic}`);
      assert.ok(!FORBIDDEN_TOPICS.includes(topic));
    }
  }
  for (const row of DEFAULT_PRICE_ROWS) assert.ok(row.low <= row.high && row.low > 0, row.id);
  assert.equal(new Set(DEFAULT_PRICE_ROWS.map((r) => r.id)).size, DEFAULT_PRICE_ROWS.length);
  const id = buttonId(BTN.SEND_REQUEST, "fl_123");
  assert.equal(id, "ws_req:fl_123");
  assert.deepEqual(parseSalesButtonId(id), { action: "req", args: ["fl_123"] });
  assert.equal(parseSalesButtonId("wa_new"), null);
  assert.ok(proposalPagePath("p 1").includes("projectId=p%201"));
});
