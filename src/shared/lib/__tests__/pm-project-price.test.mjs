import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPriceRows,
  describeCancelledLink,
  describeChange,
  describeExpertShare,
  diffEditForm,
  installmentStatusLabel,
  paidSoFar,
  parsePriceInput,
  priceChangeBlockedMessage,
  summarizeChanges,
} from "../../../modules/project-manager/lib/pm-project-price.js";

test("parsePriceInput: whole rupees of at least ₹1,000", () => {
  assert.deepEqual(parsePriceInput("85000"), { ok: true, value: 85000 });
  assert.deepEqual(parsePriceInput("₹85,000"), { ok: true, value: 85000 });
  assert.deepEqual(parsePriceInput(" 1,00,000 "), { ok: true, value: 100000 });
  assert.deepEqual(parsePriceInput("Rs. 2000"), { ok: true, value: 2000 });
  assert.equal(parsePriceInput("").ok, false);
  assert.equal(parsePriceInput("").empty, true);
  assert.equal(parsePriceInput("999").message, "The price must be at least ₹1,000 (before GST).");
  assert.equal(parsePriceInput("85000.50").ok, false);
  assert.equal(parsePriceInput("abc").ok, false);
  assert.equal(parsePriceInput("-5000").ok, false);
  assert.equal(parsePriceInput("99999999999").ok, false);
});

test("installmentStatusLabel: plain words", () => {
  assert.equal(installmentStatusLabel("PAID"), "Paid");
  assert.equal(installmentStatusLabel("due"), "Due now");
  assert.equal(installmentStatusLabel("UPCOMING"), "Later");
  assert.equal(installmentStatusLabel("LINK_SENT"), "Link sent");
  assert.equal(installmentStatusLabel(""), "");
});

const before = {
  paidAmount: 0,
  installments: [
    { sequence: 1, label: "Kickoff", percentage: 20, amount: 17000, status: "DUE" },
    { sequence: 2, label: "Midway", percentage: 30, amount: 25500, status: "UPCOMING" },
    { sequence: 3, label: "Final", percentage: 50, amount: 42500, status: "UPCOMING" },
  ],
};
const after = {
  paidAmount: 0,
  installments: [
    { sequence: 1, label: "Kickoff", percentage: 20, amount: 18000, status: "DUE" },
    { sequence: 2, label: "Midway", percentage: 30, amount: 27000, status: "UPCOMING" },
    { sequence: 3, label: "Final", percentage: 50, amount: 45000, status: "UPCOMING" },
  ],
};

test("buildPriceRows: before and after side by side, matched by part", () => {
  const rows = buildPriceRows(before, after);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    sequence: 1,
    label: "Kickoff",
    percentage: 20,
    oldAmount: 17000,
    newAmount: 18000,
    status: "DUE",
    statusLabel: "Due now",
    changed: true,
  });
  assert.equal(rows[2].statusLabel, "Later");
});

test("buildPriceRows: a part on one side only, and no plan at all", () => {
  const rows = buildPriceRows(
    { installments: [{ sequence: 2, label: "B", amount: 5, isPaid: true }, { sequence: 1, label: "A", amount: 1 }] },
    { installments: [{ sequence: 1, label: "A", amount: 1, status: "PAID" }] }
  );
  assert.deepEqual(rows.map((row) => row.sequence), [1, 2]);
  assert.equal(rows[0].changed, false);
  assert.equal(rows[1].newAmount, null);
  assert.equal(rows[1].status, "PAID");
  assert.deepEqual(buildPriceRows(null, undefined), []);
});

test("paidSoFar and priceChangeBlockedMessage", () => {
  assert.equal(paidSoFar({ paidAmount: 17000 }, 0), 17000);
  assert.equal(paidSoFar(null, 5000), 5000);
  assert.equal(paidSoFar(null, null), 0);
  assert.equal(priceChangeBlockedMessage(0), "");
  assert.equal(
    priceChangeBlockedMessage(17000),
    "The client has already paid ₹17,000. To change the price now, ask an admin."
  );
});

test("describeCancelledLink and describeExpertShare", () => {
  assert.equal(describeCancelledLink({ label: "Midway", oldAmount: { base: 25500, gst: 4590, total: 30090 } }), "Midway · ₹30,090");
  assert.equal(describeCancelledLink({ installment: 2 }), "Part 2");
  assert.equal(describeExpertShare({ from: 40000, to: 45000, alreadyPaidOrRequested: 0 }), "Expert's share: ₹40,000 → ₹45,000");
  assert.equal(describeExpertShare(null), "");
  assert.equal(describeExpertShare({ from: null, to: null }), "");
});

test("describeChange and summarizeChanges", () => {
  assert.equal(describeChange({ field: "budget", from: 85000, to: 90000 }), "Price: ₹85,000 → ₹90,000");
  assert.equal(describeChange({ field: "title", from: "Old name", to: "New name" }), 'Title: "Old name" → "New name"');
  assert.equal(describeChange({ field: "description", from: "a", to: "b" }), "Description updated");
  assert.equal(describeChange({ field: "timeline", from: "6 weeks", to: null }), "Deadline / timeline cleared");
  assert.equal(describeChange({ field: "timeline", from: null, to: "By 15 Feb" }), 'Deadline / timeline: none → "By 15 Feb"');
  assert.equal(
    summarizeChanges([
      { field: "title", from: "A b c", to: "D e f" },
      { field: "budget", from: null, to: 5000 },
    ]),
    'Title: "A b c" → "D e f" · Price: none → ₹5,000'
  );
  assert.equal(summarizeChanges(null), "");
});

test("diffEditForm: only changed fields, checked like the server", () => {
  const initial = { title: "Saffron Kitchen", description: "An ordering site", timeline: "6 weeks" };
  assert.deepEqual(diffEditForm(initial, { ...initial }), { payload: {}, errors: {} });
  assert.deepEqual(diffEditForm(initial, { ...initial, title: "  Saffron Kitchen v2 " }), {
    payload: { title: "Saffron Kitchen v2" },
    errors: {},
  });
  // An empty deadline clears it.
  assert.deepEqual(diffEditForm(initial, { ...initial, timeline: "  " }).payload, { timeline: "" });
  // No deadline before and none now: nothing to send.
  assert.deepEqual(diffEditForm({ ...initial, timeline: null }, { ...initial, timeline: "" }).payload, {});
  const bad = diffEditForm(initial, { title: "ab", description: " ", timeline: "x".repeat(121) });
  assert.deepEqual(Object.keys(bad.payload), []);
  assert.equal(bad.errors.title, "The title must be at least 3 characters.");
  assert.equal(bad.errors.description, "The description can't be empty.");
  assert.equal(bad.errors.timeline, "The deadline can be at most 120 characters.");
});
