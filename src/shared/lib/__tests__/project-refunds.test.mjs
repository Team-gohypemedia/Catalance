import test from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_NOTICE_NOTE,
  describeRefundEffect,
  formatInrPaise,
  newRefundKey,
  parseRupeesToPaise,
  paymentAmountLabel,
  paymentProblems,
  projectRefundsApi,
  refundablePayments,
  validateRefundForm,
} from "../project-refunds.js";

const website = {
  key: "WEBSITE:pay_1",
  amountPaise: 1180000,
  refundablePaise: 1180000,
  ledgerRefundedPaise: 0,
  countedInSpent: true,
  baseAmount: 10000,
  installment: 2,
  refundMode: "RAZORPAY",
};

test("refund form: full by default, part needs a valid amount up to what is left, reason required", () => {
  assert.deepEqual(validateRefundForm({ payment: website, mode: "full", reason: "Client cancelled" }), {
    ok: true,
    amountPaise: 1180000,
    full: true,
    reason: "Client cancelled",
  });
  assert.equal(validateRefundForm({ payment: website, mode: "partial", amountText: "2,500.50", reason: "Goodwill refund" }).amountPaise, 250050);
  assert.equal(validateRefundForm({ payment: website, mode: "partial", amountText: "11800", reason: "Goodwill refund" }).full, true, "all of it is a full refund");
  assert.match(validateRefundForm({ payment: website, mode: "partial", amountText: "11800.01", reason: "Goodwill" }).error, /at most ₹11,800/);
  assert.match(validateRefundForm({ payment: website, mode: "partial", amountText: "0.5", reason: "Goodwill" }).error, /smallest refund/);
  assert.match(validateRefundForm({ payment: website, mode: "partial", amountText: "abc", reason: "Goodwill" }).error, /Enter the amount/);
  assert.match(validateRefundForm({ payment: website, mode: "full", reason: " ok " }).error, /reason/);
  assert.match(validateRefundForm({ payment: null, mode: "full", reason: "Client cancelled" }).error, /Choose/);
  // WhatsApp 20% before the hire: always full, whatever was picked
  assert.equal(validateRefundForm({ payment: { ...website, fullOnly: true }, mode: "partial", amountText: "10", reason: "No expert found" }).amountPaise, 1180000);
});

test("effect text: full refund lowers the paid total and the part is due again; a part refund keeps the plan", () => {
  assert.equal(
    describeRefundEffect({ payment: website, amountPaise: 1180000 }),
    "The whole payment goes back, so the client's paid total goes down by ₹10,000 (before GST) and part 2 shows as due again. If the project stops, also pause the AI project manager."
  );
  assert.equal(describeRefundEffect({ payment: website, amountPaise: 100000 }), "A part refund: the payment plan and the client's paid total stay the same.");
  assert.match(describeRefundEffect({ payment: { ...website, refundMode: "PREPAYMENT", countedInSpent: false } }), /paid on WhatsApp before an expert was hired/);
  assert.match(CLIENT_NOTICE_NOTE, /5 to 7 working days/);
});

test("helpers: amounts, refundable list and a fresh key per attempt", () => {
  assert.equal(formatInrPaise(250050), "₹2,500.50");
  assert.equal(parseRupeesToPaise("₹1,180"), 118000);
  assert.equal(parseRupeesToPaise("-1"), null);
  const list = refundablePayments({
    payments: [website, { ...website, key: "b", refundablePaise: 0 }, { ...website, key: "c", problem: "not_captured" }, { ...website, key: "d", inProgress: true }],
  });
  assert.deepEqual(list.map((entry) => entry.key), ["WEBSITE:pay_1"]);
  const one = newRefundKey();
  const two = newRefundKey();
  assert.match(one, /^[A-Za-z0-9_-]{8,80}$/);
  assert.notEqual(one, two);
});

test("api: the right paths and methods; server messages become errors with the status", async () => {
  const calls = [];
  const authFetch = async (path, options = {}) => {
    calls.push({ path, method: options.method || "GET", body: options.body });
    if (path.endsWith("/sync")) return { ok: false, status: 409, json: async () => ({ message: "Busy", code: "IN_PROGRESS" }) };
    return { ok: true, status: 200, json: async () => ({ data: { ok: true } }) };
  };
  assert.deepEqual(await projectRefundsApi.get(authFetch, "p 1"), { ok: true });
  assert.deepEqual(await projectRefundsApi.create(authFetch, "p1", { paymentKey: "x" }), { ok: true });
  await assert.rejects(projectRefundsApi.sync(authFetch, "p1"), (error) => error.status === 409 && error.message === "Busy" && error.code === "IN_PROGRESS");
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    ["GET /projects/p%201/refunds", "POST /projects/p1/refunds", "POST /projects/p1/refunds/sync"]
  );
  assert.equal(calls[1].body, JSON.stringify({ paymentKey: "x" }));
});

test("payments Razorpay could not read: one line per reason with Razorpay's words, our amount marked, never refundable", () => {
  const notFound = "Razorpay does not have this payment under the keys this server uses.";
  const overview = {
    payments: [
      { key: "WEBSITE:pay_1", amountPaise: 1180000, amountFromRecords: true, refundablePaise: 0, problem: "razorpay_not_found", problemText: notFound, problemDetail: "The id provided does not exist" },
      { key: "WEBSITE:pay_2", amountPaise: 1652000, amountFromRecords: true, refundablePaise: 1652000, problem: "razorpay_not_found", problemText: notFound, problemDetail: "The id provided does not exist" },
      { key: "WEBSITE:pay_3", amountPaise: null, refundablePaise: 0, problem: "razorpay_unavailable", problemText: "Razorpay could not be reached.", problemDetail: null },
      { key: "WEBSITE:pay_4", amountPaise: 590000, amountFromRecords: false, refundablePaise: 590000, problem: null, problemText: null },
    ],
  };
  assert.deepEqual(paymentProblems(overview), [
    { text: notFound, details: ["The id provided does not exist"] },
    { text: "Razorpay could not be reached.", details: [] },
  ]);
  assert.deepEqual(paymentProblems(null), []);
  assert.equal(paymentAmountLabel(overview.payments[0]), "₹11,800 (our records)");
  assert.equal(paymentAmountLabel(overview.payments[2]), "Payment");
  assert.equal(paymentAmountLabel(overview.payments[3]), "₹5,900");
  // From our records is never refundable, even if an amount says so.
  assert.deepEqual(refundablePayments(overview).map((payment) => payment.key), ["WEBSITE:pay_4"]);
});
