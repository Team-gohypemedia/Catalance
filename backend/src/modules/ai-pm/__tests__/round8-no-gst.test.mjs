// Round 8 (P1), lead's extra item after B4 (international clients): a project billed without GST (export of
// services, Project.paymentPlan.gst = { rate: 0, reason: "export" }) must not show "+ ₹0 GST" in the AI PM's
// money texts. They say "No GST: export of services" (AI PM Control → Messages, "gst.none", editable); Indian
// projects stay exactly as today. In-memory fakes only: no database, no network, no AI.
import test from "node:test";
import assert from "node:assert/strict";

import { NO_GST_KEY, aiPmMessageCatalog, createAiPmTexts, fillPlaceholders, noGstVars, noGstWords, validateMessages } from "../brain/messages.js";
import { PAYMENT_LOCAL_TEXTS } from "../brain/messages-payments.js";
import { MONEY_LOCAL_TEXTS } from "../brain/messages-money.js";
import { BILLING_LOCAL_TEXTS } from "../brain/messages-billing.js";
import { checkOutgoing } from "../guard.js";
import { makeMoneyWorld, newClientMessages, WEEK } from "./money-world.mjs";

const VARS = { name: "Priya", label: "your website", phase: '"Design"', next: '"Build"', percent: "40", amount: "₹20,000", gst: "₹0", total: "₹20,000", link: "https://example.com/pay", work: "a logo", time: "3 days", days: "7", starts: "Monday, 1 February", when: "after the design is approved", paid: "₹10,000", price: "₹50,000" };
const GST_TEXT = /\{gst\}|\(GST included\)|\(GST ke saath\)|\(GST सहित\)/;
const plainFill = (template, vars) => String(template).replace(/\{([^{}\s]{1,40})\}/g, (match, name) => (vars[name] !== undefined ? String(vars[name]) : match));

const englishTexts = () => aiPmMessageCatalog().filter((entry) => GST_TEXT.test(entry.text));
const localTexts = () =>
  [PAYMENT_LOCAL_TEXTS, MONEY_LOCAL_TEXTS, BILLING_LOCAL_TEXTS].flatMap((table) =>
    Object.entries(table).flatMap(([key, byLanguage]) => Object.entries(byLanguage).filter(([, text]) => typeof text === "string" && GST_TEXT.test(text)).map(([language, text]) => ({ key, language, text })))
  );

test("every money text with GST reads 'No GST: export of services' on a project billed without GST", () => {
  const english = englishTexts();
  assert.ok(english.length >= 12, `all the money texts are covered (${english.map((entry) => entry.key).join(", ")})`);
  const t = createAiPmTexts({});
  for (const entry of english) {
    const text = t(entry.key, { ...VARS, noGst: noGstWords({ t }) });
    assert.ok(!/₹0 GST|\+ ₹0|GST =|GST included/.test(text), `${entry.key}: ${text}`);
    assert.match(text, /No GST: export of services/, entry.key);
    assert.ok(!/\{noGst\}|\{gst\}/.test(text), `${entry.key}: no placeholder left`);
    assert.equal(checkOutgoing(text, { role: "CLIENT", allowMoney: true }).ok, true, `${entry.key}: ${text}`);
  }
  const local = localTexts();
  assert.ok(local.length >= 20, "the Hinglish and Hindi versions too");
  for (const { key, language, text: template } of local) {
    const text = fillPlaceholders(template, { ...VARS, noGst: noGstWords({ language }) });
    assert.ok(!/₹0 GST|GST =|GST ke saath|GST सहित/.test(text), `${key} (${language}): ${text}`);
    assert.ok(text.includes(noGstWords({ language })), `${key} (${language})`);
  }
});

test("Indian projects: every money text is exactly as today (no noGst, nothing changes)", () => {
  const t = createAiPmTexts({});
  const india = { ...VARS, gst: "₹3,600", total: "₹23,600" };
  for (const entry of englishTexts()) assert.equal(t(entry.key, india), plainFill(entry.text, india), entry.key);
  for (const { key, language, text } of localTexts()) assert.equal(fillPlaceholders(text, india), plainFill(text, india), `${key} (${language})`);
  assert.equal(t("pay.request", india), 'Hi Priya, thank you for approving "Design". Before we start "Build", the next payment is due: 40% of the project, ₹20,000 + ₹3,600 GST = ₹23,600. You can pay securely here: https://example.com/pay');
  // noGstVars only fires for GST 0 on a real amount
  assert.deepEqual(noGstVars({ base: 20000, gst: 3600 }, "No GST"), {});
  assert.deepEqual(noGstVars({ base: 0, gst: 0 }, "No GST"), {});
  assert.deepEqual(noGstVars({ amount: 20000, gstAmount: 0 }, () => "No GST"), { noGst: "No GST" });
});

test("the words are editable in Messages, with built-in Hinglish and Hindi, and the team's wording wins", () => {
  const entry = aiPmMessageCatalog().find((item) => item.key === NO_GST_KEY);
  assert.ok(entry, "in AI PM Control → Messages");
  assert.equal(entry.group, "payments");
  assert.equal(entry.text, "No GST: export of services");
  assert.deepEqual(validateMessages({ [NO_GST_KEY]: "No GST (export of services)" }).errors, []);
  const overrides = { [NO_GST_KEY]: "GST not charged (export)" };
  const t = createAiPmTexts(overrides);
  assert.equal(noGstWords({ t }), "GST not charged (export)");
  assert.equal(noGstWords({ language: "hinglish" }), "GST nahi: export of services");
  assert.equal(noGstWords({ language: "hinglish", overrides }), "GST not charged (export)", "the team's wording wins over the built-in Hinglish");
  assert.equal(t("money.next_due", { ...VARS, noGst: noGstWords({ t }) }), "The next payment, ₹20,000 (GST not charged (export)), is due now. You can pay securely here: https://example.com/pay");
});

// ------------------------------------------------------------------ in the real engine (payment answers)

const exportWorld = async () => {
  const w = await makeMoneyWorld();
  const project = w.project();
  const plan = typeof project.paymentPlan === "string" ? JSON.parse(project.paymentPlan) : project.paymentPlan || {};
  project.paymentPlan = { ...plan, gst: { rate: 0, reason: "export" } };
  await w.start();
  await w.daily(WEEK.tue);
  return w;
};

test("engine: a client outside India asking about payments gets amounts without GST and the export words", async () => {
  const w = await exportWorld();
  const before = w.toClient().length;
  await w.client("When do I need to pay the next installment? How much have I paid so far?");
  const [answer] = newClientMessages(w, before);
  assert.equal(answer.kind, "MONEY_ANSWER");
  assert.ok(!/GST =|₹0 GST|GST included/.test(answer.body), answer.body);
  assert.match(answer.body, /Paid so far: ₹10,000 of ₹50,000 \(No GST: export of services\)\./);
  assert.match(answer.body, /The next payment, ₹20,000 \(No GST: export of services\), is due after the design is approved\./);
});

const PART_DONE = (part) => [1, 2, 3, 4].map((n) => `${n} done https://example.com/bloom/part${part}-task${n}`).join("\n");

test("engine: the payment link at a payment point names the amount without GST; the link itself carries no GST", async () => {
  const w = await exportWorld();
  for (const part of [1, 2]) {
    await w.expert(PART_DONE(part));
    await w.approve();
  }
  const request = w.toClient().find((row) => row.kind === "PAYMENT_REQUEST");
  assert.ok(request, "the payment point sent the link");
  assert.ok(!/GST =|₹0 GST/.test(request.body), request.body);
  assert.match(request.body, /₹20,000 \(No GST: export of services\)\. You can pay securely here: /);
  const link = w.links().find((row) => row.status === "CREATED" && Number(row.installment) === 2);
  assert.ok(link, "installment 2's link");
  assert.equal(Number(link.gstAmount), 0, "B4: the link itself has no GST");
  assert.equal(Number(link.totalAmount), 20000);
});
