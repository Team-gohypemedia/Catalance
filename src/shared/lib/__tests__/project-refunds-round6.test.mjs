// Round 6 (R1): per-payment reasons, key mode line and bank transfer records on the Refunds panel.
import test from "node:test";
import assert from "node:assert/strict";
import {
  bankRefundPayments,
  describeRefundEffect,
  isBankRefundPayment,
  keyModeLine,
  paymentReasonText,
  paymentStateLabel,
  refundableAmountOf,
  refundablePayments,
  validateRefundForm,
} from "../project-refunds.js";

const fresh = { key: "WEBSITE:pay_new", amountPaise: 590000, refundablePaise: 590000, refundedPaise: 0, problem: null, statusText: null, refundMode: "RAZORPAY" };
const old = {
  key: "WEBSITE:pay_may",
  amountPaise: 1180000,
  refundablePaise: 0,
  refundedPaise: 0,
  ledgerRefundedPaise: 0,
  problem: "too_old",
  statusText: "Payment older than 180 days: Razorpay no longer refunds it. Refund it by bank transfer and record it here.",
  bankRefundablePaise: 1180000,
  canRecordBankRefund: true,
  countedInSpent: true,
  baseAmount: 10000,
  refundMode: "RAZORPAY",
};
const missing = {
  key: "WEBSITE:pay_jul",
  amountPaise: 1180000,
  amountFromRecords: true,
  refundablePaise: 0,
  problem: "razorpay_not_found",
  statusText: "This payment is not found in the Razorpay account this server uses (test and live keys may be mixed, or it was paid on another account). This server uses Live keys.",
  problemDetail: "The id provided does not exist",
};
const done = { key: "WEBSITE:pay_done", amountPaise: 590000, refundablePaise: 0, refundedPaise: 590000, problem: null, statusText: "Already fully refunded." };
const overview = { payments: [old, missing, fresh, done], razorpayKeys: { mode: "live", label: "Live keys", note: "1 payment is not in the Razorpay account this server uses (Live keys)." } };

test("each payment row: its own reason and state; the good one stays refundable", () => {
  assert.deepEqual(refundablePayments(overview).map((payment) => payment.key), ["WEBSITE:pay_new"]);
  assert.deepEqual(bankRefundPayments(overview).map((payment) => payment.key), ["WEBSITE:pay_may"]);
  assert.equal(paymentStateLabel(fresh), "₹5,900 can be refunded");
  assert.equal(paymentStateLabel(old), "₹11,800 by bank transfer");
  assert.equal(paymentStateLabel(missing), "Can't refund here");
  assert.equal(paymentStateLabel(done), "Already refunded");
  assert.equal(paymentStateLabel({ ...fresh, inProgress: true }), "Refund being sent");
  assert.match(paymentReasonText(old), /^Payment older than 180 days/);
  assert.match(paymentReasonText(missing), /test and live keys may be mixed/);
  assert.equal(paymentReasonText(done), "Already fully refunded.");
  assert.equal(paymentReasonText(fresh), "");
  // An older server without statusText: the problem text, or fully refunded from the amounts.
  assert.equal(paymentReasonText({ problemText: "Razorpay could not be reached." }), "Razorpay could not be reached.");
  assert.equal(paymentReasonText({ amountPaise: 100, refundedPaise: 100 }), "Already fully refunded.");
  assert.equal(keyModeLine(overview), "Razorpay on this server: Live keys");
  assert.equal(keyModeLine({}), "");
});

test("bank transfer record: amount up to what is left, the bank reference required, effect text says nothing goes to Razorpay", () => {
  assert.equal(isBankRefundPayment(old), true);
  assert.equal(isBankRefundPayment({ ...old, inProgress: true }), false);
  assert.equal(refundableAmountOf(old), 1180000);
  assert.equal(refundableAmountOf(fresh), 590000);
  assert.match(validateRefundForm({ payment: old, mode: "full", reason: "Client cancelled", bankReference: "" }).error, /bank transfer reference/);
  assert.deepEqual(validateRefundForm({ payment: old, mode: "partial", amountText: "2000", reason: "Goodwill refund", bankReference: " UTR 123456 " }), {
    ok: true,
    amountPaise: 200000,
    full: false,
    reason: "Goodwill refund",
    bank: true,
    bankReference: "UTR 123456",
  });
  assert.match(validateRefundForm({ payment: old, mode: "partial", amountText: "11800.01", reason: "Goodwill", bankReference: "UTR123456" }).error, /at most ₹11,800/);
  // A normal Razorpay refund never asks for a reference.
  assert.equal(validateRefundForm({ payment: fresh, mode: "full", reason: "Client cancelled" }).ok, true);
  assert.match(describeRefundEffect({ payment: old, amountPaise: 1180000 }), /nothing goes through Razorpay\. The whole payment goes back, so the client's paid total goes down by ₹10,000/);
  assert.match(describeRefundEffect({ payment: old, amountPaise: 1000 }), /A part refund/);
});
