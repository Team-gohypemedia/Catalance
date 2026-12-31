import test from "node:test";
import assert from "node:assert/strict";

import { clientWaitBadge, clientWaitsByKey } from "../client-wait-labels.js";

const NOW = Date.parse("2027-01-04T05:00:00.000Z");

test("client waits: the route's answer becomes a map by step key, bad items left out", () => {
  const map = clientWaitsByKey({
    data: {
      items: [
        { key: "phase-1-w3", state: "waiting", label: "Logo, photos and page text", dueDate: "2027-01-06T12:30:00.000Z" },
        { key: "phase-1-w3", state: "received", label: "Duplicate" },
        { key: "phase-1-w1", state: "client", label: "" },
        { key: "", state: "waiting", label: "No key" },
        { key: "phase-2-w5", state: "odd", label: "Unknown state" },
        null,
      ],
    },
  });
  assert.deepEqual([...map.keys()], ["phase-1-w3", "phase-1-w1"]);
  assert.equal(map.get("phase-1-w3").state, "waiting");
  assert.equal(map.get("phase-1-w1").label, "Files from the client");
  assert.equal(clientWaitsByKey(null).size, 0);
  assert.equal(clientWaitsByKey([{ key: "a-1", state: "received", label: "Logo" }]).size, 1);
  assert.equal(clientWaitsByKey({ items: [{ key: "a-1", state: "client", label: "Logo" }] }).size, 1);
});

test("client waits: badge words for each state, the date in India time", () => {
  const waiting = clientWaitBadge({ state: "waiting", label: "Logo and photos", dueDate: "2027-01-06T12:30:00.000Z" }, { now: NOW });
  assert.equal(waiting.text, "Waiting for the client");
  assert.equal(waiting.tone, "waiting");
  assert.match(waiting.title, /^Waiting for the client: Logo and photos, asked for by 6 Jan\. You get this step once the client sends it\.$/);

  const noDate = clientWaitBadge({ state: "waiting", label: "Logo" }, { now: NOW });
  assert.equal(noDate.title, "Waiting for the client: Logo. You get this step once the client sends it.");

  const own = clientWaitBadge({ state: "client", label: "Brand colours" }, { now: NOW });
  assert.equal(own.text, "Client's step");
  assert.match(own.title, /no work for you/);

  const sent = clientWaitBadge({ state: "received", label: "Photos" }, { now: NOW });
  assert.equal(sent.text, "Sent by the client");
  assert.equal(sent.tone, "received");

  assert.equal(clientWaitBadge(null), null);
  assert.equal(clientWaitBadge({ state: "other" }), null);
});

test("client waits: a date in another year shows the year", () => {
  const badge = clientWaitBadge({ state: "waiting", label: "Logo", dueDate: "2028-02-01T12:30:00.000Z" }, { now: NOW });
  assert.match(badge.title, /1 Feb 2028/);
});
