// Round 8 (B4), senior's item 3.8: a project made for a client outside India while "No GST for clients
// outside India" is on carries the decision on its plan copy (Project.paymentPlan.gst), and every payment
// of that project follows it: the first WhatsApp link, each installment, AI PM links, extra work, monthly
// fees and the receipt. Every other project (all old ones, every Indian client) is billed exactly as
// before. Fakes only: no database, no network. Names and numbers are made up.

import test from "node:test";
import assert from "node:assert/strict";

import {
  GST_RATE,
  gstFor,
  isProjectGstExempt,
  readProjectGstRate,
  readProjectPlanSnapshot,
  resolveProjectPaymentPlan,
  rowGstRate,
  withGstSnapshot,
} from "../project-payment-plan.js";
import { periodAmounts, periodDraft } from "../monthly-billing/billing-periods.js";
import { amountsOf } from "../../ai-pm/payments/installment-links.js";
import { installmentAmounts } from "../../ai-pm/payments/payment-points.js";
import { extraAmounts } from "../../ai-pm/payments/extra-links.js";
import { computeFirstInstallment, createPrepaymentService } from "../../whatsapp-agent/sales/payments.js";
import { buildReceiptEmail, receiptHasNoGst } from "../../whatsapp-agent/sales/receipt.js";
import { createMemoryLeadStore } from "../../whatsapp-agent/sales/lead-store.js";
import { createClock, createFakePrisma, createFakeRazorpay, createFakeSettings, silentLogger } from "../../whatsapp-agent/sales/__tests__/payments-fakes.helper.mjs";

const PLAN = Object.freeze({
  parts: [
    { percentage: 30, dueAfterCompletedPhases: 0, label: { en: "to start" } },
    { percentage: 70, dueAfterCompletedPhases: 3, label: { en: "before going live" } },
  ],
  commissionPercent: 50, // client price = 2 x the quote
});
const EXPORT = Object.freeze({ rate: 0, reason: "export", decidedAt: "2027-01-02T06:00:00.000Z" });

const project = ({ gst = null, spent = 0, amount = 10000 } = {}) => ({
  id: "p1",
  title: "Website for a cafe",
  status: spent > 0 ? "IN_PROGRESS" : "AWAITING_PAYMENT",
  spent,
  paymentPlanVersion: "v3",
  paymentPlan: { ...structuredClone(PLAN), ...(gst ? { gst: { ...gst } } : {}) },
  proposals: [{ id: "pr1", status: "ACCEPTED", amount, freelancerId: "f1" }],
});

// ------------------------------------------------------------------ the decision on the plan copy
test("decision: stored once on the plan copy next to the commission; missing means 18% as before", () => {
  const plan = withGstSnapshot(structuredClone(PLAN), { exempt: true, reason: "export", at: "2027-01-02T06:00:00.000Z" });
  assert.deepEqual(plan.gst, EXPORT);
  assert.equal(plan.commissionPercent, 50, "the commission copy stays");
  assert.deepEqual(withGstSnapshot(plan, null), structuredClone(PLAN), "switching back removes only the GST key");
  assert.equal(withGstSnapshot(null, { exempt: true }), null);

  assert.equal(readProjectGstRate(project({ gst: EXPORT })), 0);
  assert.equal(readProjectGstRate(project()), GST_RATE);
  assert.equal(readProjectGstRate(null), GST_RATE);
  assert.equal(isProjectGstExempt(project({ gst: EXPORT })), true);
  assert.equal(isProjectGstExempt({ paymentPlan: JSON.stringify({ ...PLAN, gst: EXPORT }) }), true, "a JSON string row too");
  assert.equal(isProjectGstExempt({ paymentPlan: { gst: { rate: "zero" } } }), false, "a broken copy is 18%");
  assert.deepEqual(readProjectPlanSnapshot(project({ gst: EXPORT })).gst, EXPORT, "the plan snapshot carries it");
  assert.equal("gst" in readProjectPlanSnapshot(project()), false);
});

test("gstFor: left out = 18% exactly as before; a rate or a project is used when given", () => {
  for (const base of [0, 1, 999, 5000, 12345]) assert.equal(gstFor(base), Math.round(base * 0.18));
  assert.equal(gstFor(5000, 0), 0);
  assert.equal(gstFor(5000, 0.18), 900);
  assert.equal(gstFor(5000, project({ gst: EXPORT })), 0);
  assert.equal(gstFor(5000, project()), 900);
  assert.equal(gstFor(5000, undefined), 900);
  assert.equal(gstFor(5000, Number.NaN), 900, "a bad rate is never 0 by accident");
});

// ------------------------------------------------------------------ installments
test("plan: an export project's installments carry GST 0 (and say so); the same project without it is 18% as before", () => {
  const exportPlan = resolveProjectPaymentPlan(project({ gst: EXPORT }));
  assert.equal(exportPlan.gstRate, 0);
  assert.equal(exportPlan.gstExempt, true);
  assert.equal(exportPlan.gstReason, "export");
  assert.equal(exportPlan.gstTotalAmount, 0);
  assert.equal(exportPlan.totalAmountWithGst, exportPlan.totalAmount);
  assert.deepEqual(
    exportPlan.installments.map((part) => [part.amount, part.gstRate, part.gstAmount, part.totalWithGst]),
    [[6000, 0, 0, 6000], [14000, 0, 0, 14000]]
  );

  const old = resolveProjectPaymentPlan(project());
  assert.equal(old.gstRate, 0.18);
  assert.equal("gstExempt" in old, false, "an old project gets no new keys");
  assert.equal("gstReason" in old, false);
  assert.deepEqual(
    old.installments.map((part) => [part.amount, part.gstRate, part.gstAmount, part.totalWithGst]),
    [[6000, 0.18, 1080, 7080], [14000, 0.18, 2520, 16520]]
  );
  // A paid export project keeps its rate for the next part.
  const paid = resolveProjectPaymentPlan(project({ gst: EXPORT, spent: 6000 }));
  assert.equal(paid.remainingGstAmount, 0);
  assert.equal(paid.nextDueInstallment?.gstAmount ?? 0, 0);
});

test("AI PM links, payment points, extra work and monthly fees follow the project's rate; left out = 18%", () => {
  const [first] = resolveProjectPaymentPlan(project({ gst: EXPORT })).installments;
  assert.deepEqual(amountsOf(first), { base: 6000, gst: 0, total: 6000 });
  assert.deepEqual(installmentAmounts(first), { base: 6000, gst: 0, total: 6000 });
  const [oldFirst] = resolveProjectPaymentPlan(project()).installments;
  assert.deepEqual(amountsOf(oldFirst), { base: 6000, gst: 1080, total: 7080 });
  assert.deepEqual(installmentAmounts(oldFirst), { base: 6000, gst: 1080, total: 7080 });
  assert.deepEqual(amountsOf({ amount: 6000 }), { base: 6000, gst: 1080, total: 7080 }, "an installment without a rate: 18%");

  assert.deepEqual(extraAmounts(5000, project({ gst: EXPORT })), { base: 5000, gst: 0, total: 5000 });
  assert.deepEqual(extraAmounts(5000), { base: 5000, gst: 900, total: 5900 });
  assert.deepEqual(periodAmounts(5000, readProjectGstRate(project({ gst: EXPORT }))), { amount: 5000, gstAmount: 0, totalAmount: 5000 });
  assert.deepEqual(periodAmounts(5000), { amount: 5000, gstAmount: 900, totalAmount: 5900 });
  assert.equal(periodDraft({ projectId: "p1", periodNumber: 2, startsOn: "2027-01-02", base: 5000, gstRate: 0 }).gstAmount, 0);
  assert.equal(periodDraft({ projectId: "p1", periodNumber: 2, startsOn: "2027-01-02", base: 5000 }).gstAmount, 900);

  // A stored row made without GST is checked without GST; every other row as before.
  assert.equal(rowGstRate({ amount: 5000, gstAmount: 0 }), 0);
  assert.equal(rowGstRate({ baseAmount: 5000, gstAmount: 900 }), undefined);
  assert.equal(rowGstRate({ amount: 0, gstAmount: 0 }), undefined);
  assert.equal(rowGstRate({ amount: 5000 }), undefined);
});

// ------------------------------------------------------------------ the first WhatsApp link
test("first link: an export project's 20% has no GST (the Razorpay link and its notes say so); an old project is 18%", async () => {
  const exportFirst = computeFirstInstallment({ project: { ...project({ gst: EXPORT }), proposals: [] }, clientPrice: 20000 });
  assert.deepEqual({ base: exportFirst.amounts.base, gst: exportFirst.amounts.gst, total: exportFirst.amounts.total }, { base: 6000, gst: 0, total: 6000 });
  assert.equal(exportFirst.amounts.gstRate, 0);
  assert.equal(exportFirst.simple.gst, 0);
  const oldFirst = computeFirstInstallment({ project: { ...project(), proposals: [] }, clientPrice: 20000 });
  assert.deepEqual({ base: oldFirst.amounts.base, gst: oldFirst.amounts.gst, total: oldFirst.amounts.total }, { base: 6000, gst: 1080, total: 7080 });

  const now = createClock();
  const linkFor = async (gst) => {
    const row = { ...project({ gst }), id: "p_link", status: "DRAFT", ownerId: "user_1", budget: 20000, proposals: [] };
    const prisma = createFakePrisma({ now, projects: [row] });
    const razorpay = createFakeRazorpay({ now });
    const service = createPrepaymentService({ prisma, razorpay, settings: createFakeSettings({}), leadStore: createMemoryLeadStore({ now }), now, logger: silentLogger, callbackUrl: "https://catalance.test/cb", frontendUrl: "https://catalance.test" });
    const result = await service.createLink({ lead: { id: null, phone: "971500000001", projectId: "p_link" }, user: { id: "user_1", fullName: "Test Client", phone: "971500000001" }, project: { id: "p_link", title: "Website" }, clientPrice: 20000 });
    return { result, razorpay, prisma };
  };
  const exported = await linkFor(EXPORT);
  assert.deepEqual(exported.result.amounts, { base: 6000, gst: 0, total: 6000 });
  const sent = exported.razorpay.calls.create[0];
  assert.equal(sent.amount, 600000, "rupees in paise: the client still pays INR");
  assert.equal(sent.currency, "INR");
  assert.equal(sent.notes.gst_amount, "0");
  assert.equal(sent.notes.gst_note, "no GST: export of services");
  assert.equal(exported.prisma._db.whatsAppPrepayment[0].notes.noGst, "export");

  const indian = await linkFor(null);
  assert.deepEqual(indian.result.amounts, { base: 6000, gst: 1080, total: 7080 });
  assert.equal("gst_note" in indian.razorpay.calls.create[0].notes, false);
  assert.equal("noGst" in indian.prisma._db.whatsAppPrepayment[0].notes, false);
});

// ------------------------------------------------------------------ the receipt
test("receipt: a payment made without GST says 'No GST: export of services' and never shows a GST amount; others unchanged", () => {
  const paidAt = new Date("2027-01-02T06:00:00.000Z");
  const exportPrepayment = { projectId: "p1", clientPrice: 28000, baseAmount: 5600, gstAmount: 0, totalAmount: 5600, paidAt, notes: { noGst: "export" } };
  assert.equal(receiptHasNoGst({ prepayment: exportPrepayment }), true);
  assert.equal(receiptHasNoGst({ prepayment: { baseAmount: 5600, gstAmount: 1008 }, project: project({ gst: EXPORT }) }), true, "the project's decision");
  const normal = { projectId: "p1", clientPrice: 28000, baseAmount: 5600, gstAmount: 1008, totalAmount: 6608, paidAt, notes: {} };
  assert.equal(receiptHasNoGst({ prepayment: normal, project: project() }), false);

  const exportReceipt = buildReceiptEmail({ prepayment: exportPrepayment, project: { id: "p1", title: "Website" }, language: "en" });
  assert.match(exportReceipt.text, /₹5,600/);
  assert.match(exportReceipt.text, /No GST: export of services/);
  assert.doesNotMatch(exportReceipt.text, /\+ ?₹0 GST|₹0 GST|\+ 18% GST|\+ GST/);

  const normalReceipt = buildReceiptEmail({ prepayment: normal, project: { id: "p1", title: "Website" }, language: "en" });
  assert.match(normalReceipt.text, /GST/);
  assert.doesNotMatch(normalReceipt.text, /export of services/);
  assert.match(normalReceipt.text, /₹1,008/);
});
