// Round 5 (P5): the AI answers payment questions from the project's own payment plan (AI PM Control → Rules →
// "The AI answers payment questions", on by default). Status, next payment, amount, link and invoice are answered
// with fixed texts (Messages → Payment answers) and amounts from code; discounts, refunds and cancelling go to a
// person as before. The real engine on the sandbox database (money-world.mjs). No database, no network, no AI.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/money-answers.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { ANSWERABLE_INTENTS, MONEY_INTENT, claimsPaid, classifyMoneyPart, createMoneyAnswers, moneyPartsOf } from "../money-answers.js";
import { createAiPmTexts } from "../brain/messages.js";
import { periodLinkInstallment } from "../../projects/monthly-billing/billing-periods.js";
import { resolveAiPmSettings } from "../brain/settings.js";
import { checkOutgoing } from "../guard.js";
import { makeMoneyWorld, newClientMessages, PAYMENTS_PAGE, WEEK } from "./money-world.mjs";

const PART_DONE = (part) => [1, 2, 3, 4].map((n) => `${n} done https://example.com/bloom/part${part}-task${n}`).join("\n");
const kinds = (rows) => rows.map((row) => row.kind);

/** Started, first morning run done (Tuesday). */
const ready = async (options) => {
  const w = await makeMoneyWorld(options);
  await w.start();
  await w.daily(WEEK.tue);
  return w;
};

// ------------------------------------------------------------------ the classifier

test("money parts: what the plan can answer, what goes to a person, and what is not about money", () => {
  const cases = {
    "When do I need to pay the next installment?": MONEY_INTENT.NEXT,
    "How much more do I need to pay?": MONEY_INTENT.NEXT,
    "How much do I owe?": MONEY_INTENT.NEXT,
    "Have you received my payment?": MONEY_INTENT.STATUS,
    "Can you send me the payment link?": MONEY_INTENT.LINK,
    "Please send the invoice": MONEY_INTENT.INVOICE,
    "Agla payment kab hai?": MONEY_INTENT.NEXT,
    "Kitna payment baaki hai?": MONEY_INTENT.NEXT,
    "अगला भुगतान कब है?": MONEY_INTENT.NEXT,
    "Can I get a discount?": MONEY_INTENT.DISCOUNT,
    "Thoda price kam kar do": MONEY_INTENT.DISCOUNT,
    "I want a refund": MONEY_INTENT.REFUND,
    "Can I cancel the rest of the payments?": MONEY_INTENT.CANCEL,
    "How much for adding a logo also?": MONEY_INTENT.EXTRA_PRICE,
    "How much will a logo cost?": MONEY_INTENT.EXTRA_PRICE,
    "I will pay tomorrow": MONEY_INTENT.OTHER,
    "My UPI is someone@okbank, is the payment done?": MONEY_INTENT.OTHER,
  };
  for (const [text, intent] of Object.entries(cases)) assert.equal(classifyMoneyPart(text), intent, text);
  for (const text of ["How much time will it take?", "kitna time lagega?", "Can you also make the page faster?", "Looks good, thanks"]) {
    assert.equal(classifyMoneyPart(text), null, text);
  }
  assert.deepEqual([...ANSWERABLE_INTENTS].sort(), ["invoice", "link", "next", "status"]);
  const parts = moneyPartsOf("When is the next payment due? And can I get a discount?");
  assert.deepEqual(parts.map((part) => part.intent), [MONEY_INTENT.NEXT, MONEY_INTENT.DISCOUNT]);
  assert.equal(moneyPartsOf("How much extra to train my staff?")[0].newWork, true, "says it is new work");
  assert.equal(moneyPartsOf("How much is it?")[0].newWork, false, "only a price question");
});

test("a question about what was paid is not a claim that the client paid", () => {
  for (const text of ["How much have I paid so far?", "Have I paid everything?", "Did I pay already?"]) assert.equal(claimsPaid(text), false, text);
  for (const text of ["I have paid the second payment", "Payment done", "maine payment kar diya"]) assert.equal(claimsPaid(text), true, text);
});

test("Rules: The AI answers payment questions is on by default", () => {
  assert.equal(resolveAiPmSettings({}).moneyAnswers, true);
  assert.equal(resolveAiPmSettings({ moneyAnswers: false }).moneyAnswers, false);
});

// ------------------------------------------------------------------ answers in the real engine

test("payment status and next payment: one fixed answer from the plan, sent even in draft mode; nothing for a person", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("When do I need to pay the next installment? How much have I paid so far?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["MONEY_ANSWER"]);
  assert.equal(sent[0].status, "SENT", "a fixed payment text goes out even though client messages are drafts");
  assert.equal(
    sent[0].body,
    [
      "Hi Priya, here is where the payments for your website stand.",
      "Paid so far: ₹11,800 of ₹59,000 (GST included).",
      "The next payment, ₹20,000 + ₹3,600 GST = ₹23,600, is due after the design is approved.",
    ].join("\n")
  );
  assert.equal(w.escalations("MONEY").length, 0, "the plan answered it: no decision");
  assert.ok(checkOutgoing(sent[0].body, { role: "CLIENT", allowMoney: true }).ok, "passes the money safety check");
  assert.ok(!checkOutgoing(sent[0].body, { role: "CLIENT", allowMoney: false }).ok, "only because MONEY_ANSWER may carry amounts");
  const run = w.world.aiPmRunLog.rows.at(-1);
  assert.ok(run.changes.some((change) => change.entity === "money_answer" && change.intents.includes("next")), "the run log shows what was answered");
});

test("Hinglish and Hindi clients get the same answer in their language with the same amounts", async () => {
  const h = await ready({ rules: { language: "auto" } });
  h.aiProject().settings = { ...h.aiProject().settings, languages: { CLIENT: "hinglish" } };
  const before = h.toClient().length;
  await h.client("Agla payment kab dena hai? Kitna payment baaki hai?");
  const [answer] = newClientMessages(h, before);
  assert.equal(answer.kind, "MONEY_ANSWER");
  assert.equal(
    answer.body,
    [
      "Hi Priya, aapki website ke payments ki jaankari yeh hai.",
      "Ab tak paid: ₹59,000 mein se ₹11,800 (GST ke saath).",
      "Agla payment, ₹20,000 + ₹3,600 GST = ₹23,600, design approve hone par due hoga.",
    ].join("\n")
  );

  const hi = await ready({ rules: { language: "auto" } });
  hi.aiProject().settings = { ...hi.aiProject().settings, languages: { CLIENT: "hi" } };
  const start = hi.toClient().length;
  await hi.client("अगला भुगतान कब है?");
  const [hindi] = newClientMessages(hi, start);
  assert.equal(hindi.kind, "MONEY_ANSWER");
  assert.match(hindi.body, /अब तक भुगतान: ₹59,000 में से ₹11,800/);
  assert.match(hindi.body, /अगला भुगतान, ₹20,000 \+ ₹3,600 GST = ₹23,600/);
});

test("invoice: the client's Payments page, where each payment has Download invoice", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("Please send the invoice for my payment?");
  const [answer] = newClientMessages(w, before);
  assert.equal(answer.kind, "MONEY_ANSWER");
  assert.match(answer.body, new RegExp(`You can download the invoice of each payment from your Payments page on Catalance: ${PAYMENTS_PAGE.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`));
});

test("payment due now: the answer gives the open payment link of that installment", async () => {
  const w = await ready();
  for (const part of [1, 2]) {
    await w.expert(PART_DONE(part));
    await w.approve();
  }
  const link = w.links().find((row) => row.status === "CREATED" && Number(row.installment) === 2);
  assert.ok(link?.shortUrl, "the payment point sent the link of installment 2");
  w.later(90); // past the holding reply gap
  const before = w.toClient().length;
  await w.client("Can you send me the payment link?");
  const [answer] = newClientMessages(w, before);
  assert.equal(answer.kind, "MONEY_ANSWER");
  assert.match(answer.body, new RegExp(`The next payment, ₹20,000 \\+ ₹3,600 GST = ₹23,600, is due now\\. You can pay securely here: ${link.shortUrl.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`));
});

test("a client who says they paid while the plan shows it open: the facts, a holding reply, and a person checks", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("I have paid the second payment, have you received it?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["MONEY_ANSWER", "HOLDING"]);
  const [decision] = w.escalations("MONEY");
  assert.ok(decision, "a Money decision");
  assert.match(decision.decisionNeeded, /says they paid/);
});

// ------------------------------------------------------------------ never answered by the AI

test("discount: never answered; a holding reply and a Money decision, as before", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("Can I get a discount?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  const [decision] = w.escalations("MONEY");
  assert.ok(decision);
  assert.equal(decision.status, "OPEN", "the client was told a person will reply: the manager sees it (Who handles each event floor)");
});

test("refund and cancel: never answered; a holding reply and a decision for a person", async () => {
  const refund = await ready();
  let before = refund.toClient().length;
  await refund.client("I want a refund for the first payment");
  assert.deepEqual(kinds(newClientMessages(refund, before)), ["HOLDING"]);
  assert.equal(refund.escalations("REFUND_REQUEST").length, 1);
  assert.equal(refund.escalations("REFUND_REQUEST")[0].status, "OPEN");

  const cancel = await ready();
  before = cancel.toClient().length;
  await cancel.client("Can I cancel the rest of the payments?");
  const sent = newClientMessages(cancel, before);
  assert.ok(!kinds(sent).includes("MONEY_ANSWER"), "the AI does not answer cancelling");
  assert.ok(kinds(sent).includes("HOLDING"));
  assert.ok(cancel.escalations().some((row) => ["MONEY", "REFUND_REQUEST"].includes(row.type)), "a person decides");
});

test("a payment question with a discount: the plan answers the payment part; the discount goes to a person", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("When is the next payment due? And can I get a discount?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["MONEY_ANSWER", "HOLDING"]);
  assert.ok(!/discount/i.test(sent[0].body));
  const [decision] = w.escalations("MONEY");
  assert.match(decision.triedSoFar, /answered the payment status from the plan/);
});

test("payment details in the message (UPI, password): never answered by the AI", async () => {
  const w = await ready();
  const before = w.toClient().length;
  await w.client("My UPI is someone@okbank, is the payment done?");
  const sent = newClientMessages(w, before);
  assert.ok(!kinds(sent).includes("MONEY_ANSWER"));
  assert.ok(w.escalations("MONEY").length >= 1);
});

test("Rules switch off: every money message goes to a person exactly as before", async () => {
  const w = await ready({ rules: { moneyAnswers: false } });
  const before = w.toClient().length;
  await w.client("When do I need to pay the next installment?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  assert.equal(w.escalations("MONEY").length, 1);
});

// ------------------------------------------------------------------ monthly services

test("monthly service: the answer also gives the next month, its fee with GST and its link", async () => {
  const outbox = [];
  const answers = createMoneyAnswers({
    logger: { warn() {} },
    getPayments: () => ({
      listLinks: async () => [{ status: "CREATED", installment: periodLinkInstallment(2), shortUrl: "https://example.com/pay/month-2", totalAmount: 11800 }],
    }),
    paymentsPageUrl: () => PAYMENTS_PAGE,
    loadMoney: async () => ({
      project: { id: "p1", paymentPlan: { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }], billing: { mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 } } },
      plan: { paidTotalWithGst: 11800, totalAmountWithGst: 11800, isFullyPaid: true },
    }),
    billingStore: { listForProject: async () => [{ periodNumber: 1, status: "PAID" }, { periodNumber: 2, status: "LINK_SENT", amount: 10000, gstAmount: 1800, startsOn: "2027-02-03" }] },
    longDate: () => "3 February 2027",
    sendMessage: async (ctx, spec) => {
      outbox.push(spec);
      return { outbox: { id: "o1", status: "SENT" }, status: "SENT" };
    },
    logChange: () => null,
    languageFor: () => "en",
  });
  const ctx = {
    rules: {},
    now: new Date("2027-01-31T05:00:00Z"),
    t: createAiPmTexts({}),
    brain: {},
    aiProject: { id: "a1", serviceKey: "social_media" },
    project: { id: "p1", title: "Bloom Bakery social media", serviceType: "Social Media" },
    client: { id: "c1", fullName: "Priya Test" },
    phases: [],
  };
  const result = await answers.answer(ctx, { id: "m1", content: "When is the next payment?" }, [{ part: "When is the next payment?", intent: MONEY_INTENT.NEXT }]);
  assert.equal(result.sent, true);
  const [spec] = outbox;
  assert.equal(spec.kind, "MONEY_ANSWER");
  assert.match(spec.composed.body, /Everything in your payment plan is paid\. Thank you!/);
  assert.match(spec.composed.body, /The next month starts on 3 February 2027\. Its fee is ₹10,000 \+ ₹1,800 GST = ₹11,800\. You can pay here: https:\/\/example\.com\/pay\/month-2/);
  assert.equal(await answers.answer({ ...ctx, rules: { moneyAnswers: false } }, { id: "m2", content: "x" }, [{ intent: MONEY_INTENT.NEXT }]), null, "Rules off: nothing is answered");
});
