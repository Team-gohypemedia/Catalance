// Round 6 (R2): Admin → Problems showed "Some lists could not be read: wa_no_accept" on the live site. The
// "No expert accepted" query selected WhatsAppLead.name, a field the model does not have (it is displayName),
// so the real Prisma client threw on every load. The old fake accepted any field. These tests run every
// source of the queue against a strict fake built from schema.prisma, which refuses unknown fields like Prisma.

import test from "node:test";
import assert from "node:assert/strict";

import { loadProblems, resolveProblems } from "../problems-queue.js";
import { createStrictDb, readSchema, validateArgs } from "./strict-prisma.helper.mjs";

const NOW = new Date("2027-01-06T10:00:00.000Z");
const HOURS = (h) => new Date(NOW.getTime() - h * 3600 * 1000);
const fakeHealth = async () => [];

test("the strict fake refuses a field the model does not have, like Prisma", () => {
  const schema = readSchema();
  assert.ok(schema.WhatsAppLead.displayName, "the schema is read");
  assert.equal(schema.WhatsAppLeadEvent.lead.relation, true, "relations are known");
  assert.throws(
    () => validateArgs("WhatsAppLeadEvent", { select: { id: true, lead: { select: { id: true, name: true } } } }, schema),
    /Unknown field `name` for select statement on model `WhatsAppLead`/
  );
  assert.throws(() => validateArgs("WhatsAppLeadEvent", { orderBy: { when: "desc" } }, schema), /Unknown field `when` for orderBy/);
  assert.throws(() => validateArgs("WhatsAppLeadEvent", { where: { kind: "x" } }, schema), /Unknown field `kind` for where filter/);
  assert.doesNotThrow(() => validateArgs("WhatsAppLeadEvent", { where: { type: { in: ["a"] }, createdAt: { gte: NOW } }, orderBy: { createdAt: "desc" } }, schema));
});

test("every list of the problems queue reads only fields the database has (wa_no_accept included)", async () => {
  const db = createStrictDb({
    rows: {
      whatsAppLeadEvent: [
        { id: "e1", type: "no_accept_24h", data: { sent: ["f1", "f2"] }, createdAt: HOURS(2), lead: { id: "l1", phone: "91XXXXXXXXXX", displayName: "Bloom Bakery", stage: "sent", projectId: "p3" } },
      ],
      project: [{ id: "p3", title: "Bakery website", managerId: "pm1", status: "OPEN", deletedAt: null, isInternal: false, owner: { isTest: false } }],
    },
  });
  const { rows, errors } = await loadProblems({ db, loadHealth: fakeHealth, now: () => NOW });
  assert.deepEqual(errors, [], `no list failed: ${JSON.stringify(errors)}`);
  const noAccept = rows.find((row) => row.source === "wa_no_accept");
  assert.ok(noAccept, "the No expert accepted row is listed");
  assert.equal(noAccept.title, "No expert accepted for Bloom Bakery", "the lead's name comes from displayName");
  assert.equal(noAccept.detail, "Sent to 2 more expert(s).");
  const sources = new Set(db.calls.map((call) => call.model));
  for (const model of ["aiPmEscalation", "adminEscalation", "dispute", "whatsAppLeadEvent", "whatsAppPrepayment", "payoutRequest"]) {
    assert.ok(sources.has(model), `${model} was queried`);
  }
});

test("dismissing a No expert accepted row writes only known fields", async () => {
  const writes = [];
  const db = createStrictDb({ writes });
  const result = await resolveProblems({ db, items: [{ source: "wa_no_accept", id: "e1" }], userId: "admin1", note: "handled", now: () => NOW });
  assert.deepEqual(result.done, ["wa_no_accept:e1"]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].model, "whatsAppBotSetting");
});
