// The small shared stores of the admin controls round: funnel steps, setting versions (undo) and
// Inbox takeovers. A fake prisma stands in for the database.
import test from "node:test";
import assert from "node:assert/strict";

import { toStoredPhone, samePhone } from "../stored-phone.js";
import { createFunnelStore, FUNNEL_STEPS } from "../funnel.js";
import { createSettingVersionStore } from "../setting-versions.js";
import { createTakeoverStore } from "../takeover.js";

const quiet = { warn: () => {} };

const fakeTable = (idField = "id") => {
  const rows = [];
  let next = 1;
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === "object" && !(value instanceof Date)) {
        if ("in" in value) return value.in.includes(row[key]);
        if ("gte" in value || "lt" in value) return (!value.gte || row[key] >= value.gte) && (!value.lt || row[key] < value.lt);
      }
      return row[key] === value;
    });
  return {
    rows,
    async create({ data }) {
      const row = { [idField]: data[idField] ?? `r${next++}`, createdAt: new Date(Date.now() + next), ...data };
      rows.push(row);
      return row;
    },
    async findMany({ where = {}, orderBy, skip = 0, take } = {}) {
      let out = rows.filter((row) => matches(row, where));
      if (orderBy?.createdAt === "desc") out = [...out].sort((a, b) => b.createdAt - a.createdAt);
      out = out.slice(skip, take === undefined ? undefined : skip + take);
      return out;
    },
    async findUnique({ where }) {
      return rows.find((row) => matches(row, where)) || null;
    },
    async deleteMany({ where }) {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
    async upsert({ where, create, update }) {
      const found = rows.find((row) => matches(row, where));
      if (found) return Object.assign(found, update);
      return this.create({ data: create });
    },
  };
};

test("phones are stored as country code + number", () => {
  assert.equal(toStoredPhone("98765 43210"), "919876543210");
  assert.equal(toStoredPhone("+91 98765-43210"), "919876543210");
  assert.equal(toStoredPhone("09876543210"), "919876543210");
  assert.equal(toStoredPhone("919876543210"), "919876543210");
  assert.equal(toStoredPhone("447700900123"), "447700900123");
  assert.equal(toStoredPhone("123"), "");
  assert.equal(samePhone("9876543210", "+919876543210"), true);
  assert.equal(samePhone("", ""), false);
});

test("funnel: steps are stored in one phone format; bad steps and failures never throw", async () => {
  const table = fakeTable();
  const store = createFunnelStore({ prisma: { whatsAppFunnelEvent: table }, logger: quiet });
  assert.equal(await store.record({ phone: "9876543210", engine: "bot_control", step: "service_picked", service: "website", data: { name: "Priya", ok: true, nested: { x: 1 } } }), true);
  assert.equal(table.rows[0].phone, "919876543210");
  assert.deepEqual(table.rows[0].data, { name: "Priya", ok: true });
  assert.equal(await store.record({ phone: "9876543210", step: "made_up" }), false);
  assert.equal(await store.record({ phone: "", step: "paid" }), false);
  assert.ok(FUNNEL_STEPS.includes("talk_to_human"));

  const broken = createFunnelStore({ prisma: {}, logger: quiet });
  assert.equal(await broken.record({ phone: "9876543210", step: "paid" }), false);
  await assert.rejects(() => broken.list({}), /migration/);
});

test("setting versions: a copy per save, newest first, only the newest kept; saving never throws", async () => {
  const table = fakeTable();
  const store = createSettingVersionStore({ prisma: { whatsAppSettingVersion: table }, keep: 3, logger: quiet });
  for (let i = 1; i <= 5; i += 1) await store.save({ scope: "price_table", value: { rows: [i] }, note: `save ${i}`, userId: "admin1" });
  await store.save({ scope: "service_questions:svc1", value: [{ slug: "goal" }] });
  const list = await store.list("price_table");
  assert.equal(list.length, 3);
  assert.equal(list[0].note, "save 5");
  assert.equal("value" in list[0], true); // the fake returns whole rows; prisma's select trims them
  const copy = await store.get(list[2].id);
  assert.deepEqual(copy.value, { rows: [3] });

  const broken = createSettingVersionStore({ prisma: {}, logger: quiet });
  assert.equal(await broken.save({ scope: "price_table", value: {} }), null);
  await assert.rejects(() => broken.list("price_table"), /migration/);
});

test("takeover: take over, check and hand back by any phone format; an unreadable table means not taken over", async () => {
  const table = fakeTable("phone");
  const store = createTakeoverStore({ prisma: { whatsAppTakeover: table }, logger: quiet });
  assert.equal(await store.isTakenOver("919876543210"), false);
  await store.takeOver("98765 43210", { userId: "admin1", note: "Gourav is talking" });
  assert.equal(await store.isTakenOver("919876543210"), true);
  assert.equal((await store.list()).length, 1);
  await store.takeOver("+91 9876543210", { userId: "admin2" });
  assert.equal(table.rows.length, 1);
  assert.equal(table.rows[0].byUserId, "admin2");
  assert.equal(await store.handBack("9876543210"), true);
  assert.equal(await store.isTakenOver("919876543210"), false);
  assert.equal(await store.handBack("9876543210"), false);
  await assert.rejects(() => store.takeOver("12"), /phone number/);

  const broken = createTakeoverStore({ prisma: {}, logger: quiet });
  assert.equal(await broken.isTakenOver("919876543210"), false);
});
