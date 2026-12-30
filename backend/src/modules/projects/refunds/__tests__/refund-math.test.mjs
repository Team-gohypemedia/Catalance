import test from "node:test";
import assert from "node:assert/strict";
import {
  REFUND_KIND,
  REFUND_STATUS,
  baseShareOfPayment,
  buildClientRefundNotice,
  checkRefundAmount,
  computeRefundablePaise,
  deriveBaseFromTotal,
  formatInrPaise,
  isDefiniteRazorpayRejection,
  ledgerRefundedPaise,
  mapRazorpayRefundStatus,
  parseRupeesToPaise,
  processedRefundedPaise,
  refundReceipt,
} from "../refund-math.js";

test("amounts: rupees typed in the dialog become whole paise; bad input is refused", () => {
  assert.equal(parseRupeesToPaise("2500"), 250000);
  assert.equal(parseRupeesToPaise("2,500.50"), 250050);
  assert.equal(parseRupeesToPaise("₹ 1,180"), 118000);
  assert.equal(parseRupeesToPaise(99.5), 9950);
  for (const bad of ["", "abc", "-5", "0", "1.234", null, undefined, "1e3"]) assert.equal(parseRupeesToPaise(bad), null, String(bad));
  assert.equal(formatInrPaise(1180000), "₹11,800");
  assert.equal(formatInrPaise(250050), "₹2,500.50");
});

test("base share: 11,800 incl. 18% GST is a 10,000 base; a total without GST is its own base", () => {
  assert.equal(deriveBaseFromTotal(11800), 10000);
  assert.equal(deriveBaseFromTotal(5900), 5000);
  assert.equal(deriveBaseFromTotal(10000), 10000);
  assert.equal(baseShareOfPayment({ amountPaise: 1180000 }), 10000);
  assert.equal(baseShareOfPayment({ amountPaise: 1180000, baseAmount: 9999 }), 9999, "a known base wins");
});

test("refundable: the larger of Razorpay's refunded total and ours counts (never over-refund)", () => {
  assert.equal(computeRefundablePaise({ amountPaise: 1180000 }), 1180000);
  assert.equal(computeRefundablePaise({ amountPaise: 1180000, razorpayRefundedPaise: 200000, ledgerPaise: 100000 }), 980000);
  assert.equal(computeRefundablePaise({ amountPaise: 1180000, razorpayRefundedPaise: 0, ledgerPaise: 300000 }), 880000);
  assert.equal(computeRefundablePaise({ amountPaise: 1180000, razorpayRefundedPaise: 1180000 }), 0);
  const rows = [
    { id: "a", status: REFUND_STATUS.PROCESSED, amountPaise: 100 },
    { id: "b", status: REFUND_STATUS.PENDING, amountPaise: 200 },
    { id: "c", status: REFUND_STATUS.FAILED, amountPaise: 400 },
    { id: "d", status: REFUND_STATUS.CREATING, amountPaise: 800 },
  ];
  assert.equal(ledgerRefundedPaise(rows), 1100, "failed refunds give the amount back");
  assert.equal(ledgerRefundedPaise(rows, { excludeId: "d" }), 300);
  assert.equal(processedRefundedPaise(rows), 100);
});

test("checkRefundAmount: full and partial, over-refund and below ₹1 refused, WhatsApp 20% full only", () => {
  const payment = { amountPaise: 1180000, refundablePaise: 1180000 };
  assert.deepEqual(checkRefundAmount({ payment, full: true }), { ok: true, amountPaise: 1180000, kind: REFUND_KIND.FULL });
  assert.deepEqual(checkRefundAmount({ payment, full: false, amountPaise: 250000 }), { ok: true, amountPaise: 250000, kind: REFUND_KIND.PARTIAL });
  assert.equal(checkRefundAmount({ payment, full: false, amountPaise: 1180000 }).kind, REFUND_KIND.FULL, "all of it = full");
  assert.equal(checkRefundAmount({ payment, full: false, amountPaise: 1180001 }).code, "OVER_REFUND");
  assert.equal(checkRefundAmount({ payment, full: false, amountPaise: 99 }).code, "BAD_AMOUNT");
  assert.equal(checkRefundAmount({ payment: { ...payment, refundablePaise: 0 }, full: true }).code, "NOTHING_TO_REFUND");
  assert.equal(checkRefundAmount({ payment: { ...payment, fullOnly: true }, full: false, amountPaise: 100 }).code, "FULL_ONLY");
  // after an earlier part refund, "full" is the rest
  assert.deepEqual(checkRefundAmount({ payment: { amountPaise: 1180000, refundablePaise: 930000 }, full: true }), {
    ok: true,
    amountPaise: 930000,
    kind: REFUND_KIND.FULL,
  });
});

test("Razorpay statuses and errors: unknown means pending; only a 4xx is a sure 'not created'", () => {
  assert.equal(mapRazorpayRefundStatus("processed"), REFUND_STATUS.PROCESSED);
  assert.equal(mapRazorpayRefundStatus("failed"), REFUND_STATUS.FAILED);
  assert.equal(mapRazorpayRefundStatus("pending"), REFUND_STATUS.PENDING);
  assert.equal(mapRazorpayRefundStatus(undefined), REFUND_STATUS.PENDING);
  assert.equal(isDefiniteRazorpayRejection({ statusCode: 400 }), true);
  assert.equal(isDefiniteRazorpayRejection({ statusCode: 502 }), false);
  assert.equal(isDefiniteRazorpayRejection(new TypeError("Cannot read properties of undefined")), false);
  assert.ok(refundReceipt("c".repeat(60)).length <= 40);
});

test("client notice: amount, reason, 5 to 7 working days, plain words without dashes", () => {
  const notice = buildClientRefundNotice({ amountPaise: 1180000, projectTitle: "Cleclo website", reason: "No expert was assigned in time." });
  assert.equal(notice.title, "Your refund is on its way");
  assert.equal(
    notice.message,
    'We have refunded ₹11,800 for "Cleclo website". Reason: No expert was assigned in time. The money will reach your account in 5 to 7 working days.'
  );
  assert.doesNotMatch(notice.message, /[-–—]/);
});
