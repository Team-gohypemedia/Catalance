// Round 5 (P5): paid extra work (AI PM Control → Rules → "The AI prices extra work", off by default). Decision 1: the
// AI adds paid extra work only after the client says yes. Decision 3: it quotes the matched price row's Recommended
// price + 18% GST; a smaller version gets the Basic price, a bigger one the Premium price (a row without one sends
// the ask to a manager). No row fits → a manager. The real engine on the sandbox database with a made-up Razorpay
// and a signed made-up webhook (money-world.mjs). No database, no network, no AI.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/extras.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { EXTRA_OPTION, isYesToQuote, matchExtraRow, optionPrice, projectPriceService, usualDays, versionAsked } from "../extras.js";
import { resolveAiPmSettings } from "../brain/settings.js";
import { everyEventTo, HANDLED_BY_AI } from "../event-handling.js";
import { buildPaymentTracker } from "../payments/tracker.js";
import { resolveProjectPayoutPlan } from "../../projects/project-payout-plan.js";
import { extraAmounts } from "../payments/extra-links.js";
import { validateSetting } from "../../whatsapp-agent/sales/settings.js";
import { DEFAULT_PRICE_ROWS } from "../../whatsapp-agent/sales/constants.js";
import { LOGO_ROW, makeMoneyWorld, newClientMessages, priceTable, WEEK } from "./money-world.mjs";

const ON = { extrasEnabled: true };
const kinds = (rows) => rows.map((row) => row.kind);
const SCOPE = (message) => (/\b(also add|please add)\b/i.test(message.content) ? { type: "SCOPE_CHANGE", isOutsideScope: true, summary: "new work" } : null);

/** Started, first morning run done (Tuesday). */
const ready = async (options = {}) => {
  const w = await makeMoneyWorld({ ...options, rules: { ...ON, ...(options.rules || {}) } });
  await w.start();
  await w.daily(WEEK.tue);
  return w;
};

/** Quoted for a logo, as a client asks: "Can you also design a logo for us? What is the price?" */
const quoted = async (options) => {
  const w = await ready(options);
  const before = w.toClient().length;
  await w.client("Can you also design a logo for us? What is the price?");
  return { w, sent: newClientMessages(w, before) };
};

// ------------------------------------------------------------------ the pieces

test("Rules: The AI prices extra work is off by default; a quote is valid for 7 days unless changed", () => {
  const rules = resolveAiPmSettings({});
  assert.equal(rules.extrasEnabled, false);
  assert.equal(rules.extrasQuoteDays, 7);
  assert.equal(resolveAiPmSettings({ extrasEnabled: true, extrasQuoteDays: 3 }).extrasQuoteDays, 3);
});

test("price rows: a request is matched to a one-time row; the Recommended, Basic and Premium prices", () => {
  const table = priceTable();
  const own = projectPriceService(table, { serviceKey: "website", title: "Bloom Bakery website" });
  assert.equal(own, "website");
  assert.equal(matchExtraRow(table, { text: "Can you also design a logo for us?", projectService: own })?.id, "brand_logo");
  assert.equal(matchExtraRow(table, { text: "How much extra to train my staff on using the site?", projectService: own }), null, "no row fits");
  assert.equal(matchExtraRow(table, { text: "Please add a page to the website", projectService: own }), null, "the project's own service alone is not a row: a whole new website is never quoted");
  assert.ok(!DEFAULT_PRICE_ROWS.some((row) => row.unit === "month" && matchExtraRow({ rows: [row] }, { text: row.scenario, projectService: own })), "rows billed by the month are never quoted");
  const logo = table.rows.find((row) => row.id === "brand_logo");
  assert.equal(optionPrice(logo), 6500, "decision 3: the Recommended price");
  assert.equal(optionPrice(logo, EXTRA_OPTION.BASIC), 3000);
  assert.equal(optionPrice(logo, EXTRA_OPTION.PREMIUM), 9000);
  assert.equal(optionPrice({ ...logo, premium: undefined }, EXTRA_OPTION.PREMIUM), null, "no Premium price: none is made up");
  assert.equal(optionPrice({ ...logo, premium: 6000 }, EXTRA_OPTION.PREMIUM), null, "a Premium price at or below Recommended is not used");
  assert.deepEqual(extraAmounts(6500), { base: 6500, gst: 1170, total: 7670 });
  assert.equal(usualDays("3 to 7 days"), 7);
  assert.equal(usualDays("1 to 2 weeks"), 14);
});

test("which version the client asks for, and what counts as YES", () => {
  assert.equal(versionAsked("Can I get a smaller version?"), EXTRA_OPTION.BASIC);
  assert.equal(versionAsked("Basic wala chahiye"), EXTRA_OPTION.BASIC);
  assert.equal(versionAsked("Can we get the premium version?"), EXTRA_OPTION.PREMIUM);
  assert.equal(versionAsked("bada version bhejo"), EXTRA_OPTION.PREMIUM);
  assert.equal(versionAsked("Make the logo bigger"), null, "a change, not a version");
  assert.equal(versionAsked("Thanks"), null);
  for (const text of ["YES", "yes please add it", "Haan kar do", "ji haan"]) assert.equal(isYesToQuote(text), true, text);
  for (const text of ["no not now", "ok", "yes but later", "Yes, the design looks good and I also want to change the colours on the home page"]) assert.equal(isYesToQuote(text), false, text);
});

test("price table: Premium is optional, must be between low and high and above Recommended; it has its own list", () => {
  const withLogo = (patch) => ({ rows: DEFAULT_PRICE_ROWS.map((row) => (row.id === "brand_logo" ? { ...row, basic: 3000, recommended: 6500, ...patch } : row)) });
  const ok = validateSetting("price_table", withLogo({ premium: 9000, includes: { basic: ["1 idea"], recommended: ["3 ideas"], premium: ["5 ideas"] } }));
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const logo = ok.value.rows.find((row) => row.id === "brand_logo");
  assert.equal(logo.premium, 9000);
  assert.deepEqual(logo.includes.premium, ["5 ideas"]);
  const none = validateSetting("price_table", withLogo({}));
  assert.equal(none.ok, true);
  assert.equal("premium" in none.value.rows.find((row) => row.id === "brand_logo"), false, "no Premium: nothing stored");
  const nulled = validateSetting("price_table", withLogo({ premium: null }));
  assert.equal("premium" in nulled.value.rows.find((row) => row.id === "brand_logo"), false);
  const low = validateSetting("price_table", withLogo({ premium: 6000 }));
  assert.equal(low.ok, false);
  assert.match(low.errors[0].message, /Premium must be higher than Recommended/);
  const high = validateSetting("price_table", withLogo({ premium: 20000 }));
  assert.equal(high.ok, false);
  assert.match(high.errors[0].message, /Premium must be between low and high/);
  const basicOnly = validateSetting("price_table", { rows: DEFAULT_PRICE_ROWS.map((row) => (row.id === "brand_logo" ? { ...row, basic: 3000, premium: 2500 } : row)) });
  assert.equal(basicOnly.ok, false);
  assert.match(basicOnly.errors.map((error) => error.message).join(" "), /Premium must be higher than Basic/);
});

// ------------------------------------------------------------------ off by default

test("off (the default): a price for new work goes to a person as before; no quote, no link", async () => {
  const w = await makeMoneyWorld();
  await w.start();
  await w.daily(WEEK.tue);
  const before = w.toClient().length;
  await w.client("How much for adding a logo also?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  assert.equal(w.escalations().length, 1, "a decision for a person, as before round 5");
  assert.equal(w.quotes().length, 0);
  assert.equal(w.outbox({ kind: "EXTRA_WORK" }).length, 0);

  const scope = await makeMoneyWorld({ tagAs: SCOPE });
  await scope.start();
  await scope.daily(WEEK.tue);
  await scope.client("Please also add a logo to the website.");
  assert.equal(scope.escalations("SCOPE_CHANGE").length, 1, "the AI reader's SCOPE_CHANGE: the scope decision as before");
  assert.doesNotMatch(scope.escalations("SCOPE_CHANGE")[0].decisionNeeded, /price table/);
  assert.equal(scope.outbox({ kind: "EXTRA_WORK" }).length, 0);
});

// ------------------------------------------------------------------ the quote, YES, the link, the payment

test("a row fits: the Recommended price + GST in a fixed text, sent even in draft mode; the quote is kept; nothing for a person", async () => {
  const { w, sent } = await quoted();
  assert.deepEqual(kinds(sent), ["EXTRA_WORK"]);
  assert.equal(sent[0].status, "SENT");
  assert.equal(
    sent[0].body,
    "Hi Priya, we can add this to your project: Logo. Price: ₹6,500 + ₹1,170 GST = ₹7,670. Usual time: 3 to 7 days. Reply YES to add it and we will send you the payment link. This price is valid for 7 days. If you would like a smaller or a bigger version, just tell us.\nIt includes: 3 logo ideas, 2 rounds of changes, Final files."
  );
  const [quote] = w.quotes();
  assert.equal(quote.status, "quoted");
  assert.equal(quote.option, "recommended");
  assert.equal(quote.base, 6500);
  assert.equal(new Date(quote.expiresAt).getTime() - new Date(quote.quotedAt).getTime(), 7 * 24 * 60 * 60 * 1000);
  assert.equal(w.escalations().length, 0, "no decision");
  assert.equal(w.outbox({ kind: "QUESTION_ANSWER" }).length, 0, "the rest of the message is the same request: not answered again");
});

test("the AI reader calls it new work (SCOPE_CHANGE): quoted from the price table too", async () => {
  const w = await ready({ tagAs: SCOPE });
  const before = w.toClient().length;
  await w.client("Please also add a logo to the website.");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["EXTRA_WORK"]);
  assert.match(sent[0].body, /Logo\. Price: ₹6,500 \+ ₹1,170 GST = ₹7,670/);
  assert.equal(w.escalations("SCOPE_CHANGE").length, 0);
});

test("YES: a payment link for extra work (installment 2001, label Extra: Logo) with the quote's amounts", async () => {
  const { w } = await quoted();
  const before = w.toClient().length;
  await w.client("YES");
  const [link] = w.links().filter((row) => Number(row.installment) > 2000);
  assert.equal(link.installment, 2001);
  assert.equal(link.label, "Extra: Logo");
  assert.deepEqual([link.baseAmount, link.gstAmount, link.totalAmount], [6500, 1170, 7670]);
  assert.equal(link.notes.extraQuoteId, w.quotes()[0].id);
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["EXTRA_WORK"]);
  assert.equal(sent[0].body, `Thank you, Priya. Here is the payment link for Logo, ₹6,500 + ₹1,170 GST = ₹7,670: ${link.shortUrl} We add the work to your project as soon as it is paid.`);
  assert.equal(w.quotes()[0].status, "link_sent");
  assert.equal(w.quotes()[0].installment, 2001);
  assert.equal(w.phases().length, 4, "nothing is added before the payment");
});

test("paid (signed webhook): the extra part and its tasks join the plan, both sides are told, revenue waits for the plan, the tracker shows it", async () => {
  const { w } = await quoted();
  await w.client("YES");
  const outcome = await w.payExtraLink();
  assert.equal(outcome.recorded, true, JSON.stringify(outcome));
  assert.equal(outcome.installment, 2001);
  const before = w.toClient().length;
  await w.engine.runExtras(w.id, { trigger: "test" });

  const extra = w.phases().at(-1);
  assert.equal(extra.name, "Extra: Logo");
  assert.equal(extra.status, "IN_PROGRESS");
  assert.match(extra.sopPhaseId, /^extra:/);
  assert.deepEqual(w.tasksOf(extra).map((task) => task.title), ["Extra: 3 logo ideas", "Extra: 2 rounds of changes", "Extra: Final files"]);
  assert.ok(w.tasksOf(extra).every((task) => task.status === "TODO" && task.waitingOn === "FREELANCER"));
  const [thanks] = newClientMessages(w, before);
  assert.equal(thanks.kind, "EXTRA_WORK");
  assert.match(thanks.body, /^Thank you, Priya\. Your payment for Logo is received\. The work is added to your project and should be ready by /);
  const [expert] = w.outbox({ kind: "EXTRA_WORK", toRole: "FREELANCER" });
  assert.match(expert.body, /^Hi Arjun, the client added extra work to the Bloom Bakery website: Logo\. Its tasks are in your list, due by /);
  assert.ok(!/₹|\d{3,}|price|paid|payment/i.test(expert.body), "the expert hears nothing about money");
  assert.equal(w.quotes()[0].status, "paid");

  // The plan itself is not fully paid yet: the extra's base waits so the plan never reads it as an installment.
  assert.equal(w.project().spent, 10000);
  const [link] = w.links().filter((row) => Number(row.installment) === 2001);
  assert.equal(link.notes.countedInSpent, false);
  assert.equal(link.notes.expertShare > 0, true, "the expert's share is noted for their earnings");

  let tracker = buildPaymentTracker({ project: w.project(), plan: null, links: w.links(), aiProject: w.aiProject(), available: true, now: w.now() });
  assert.equal(tracker.extras.length, 1);
  assert.equal(tracker.extras[0].work, "Logo");
  assert.equal(tracker.extras[0].status, "paid");
  assert.equal(tracker.extras[0].totalAmount, 7670);
  assert.equal(tracker.extras[0].installment, 2001);
  assert.equal(tracker.extras[0].countedInRevenue, false);

  // A repeated webhook changes nothing.
  const tasks = w.world.aiPmTask.rows.length;
  const rows = w.world.aiPmOutbox.rows.length;
  await w.engine.runExtras(w.id, { trigger: "test" });
  assert.equal(w.world.aiPmTask.rows.length, tasks);
  assert.equal(w.world.aiPmOutbox.rows.length, rows);

  // The plan gets fully paid: the next run counts the extra in Project.spent, once.
  await w.world.project.update({ where: { id: w.people.project.id }, data: { spent: 50000 } });
  await w.engine.checkPayments(w.id, { trigger: "test" });
  assert.equal(w.project().spent, 56500);
  await w.engine.checkPayments(w.id, { trigger: "test" });
  assert.equal(w.project().spent, 56500, "counted once");
  tracker = buildPaymentTracker({ project: w.project(), plan: null, links: w.links(), aiProject: w.aiProject(), available: true, now: w.now() });
  assert.equal(tracker.extras[0].countedInRevenue, true);
});

test("the client approves the extra part: thanks to both sides; the expert's share becomes payable; the plan's own parts are untouched", async () => {
  const { w } = await quoted();
  await w.client("YES");
  await w.payExtraLink();
  await w.engine.runExtras(w.id, { trigger: "test" });
  const payoutPart = () => {
    const proposals = w.world.proposal.rows.filter((row) => row.projectId === w.people.project.id);
    return resolveProjectPayoutPlan({ ...w.project(), proposals }, { extraWork: w.links() }).parts.find((part) => part.isExtra);
  };
  assert.equal(payoutPart().isEarned, false, "paid, not yet approved: not earned");
  const extra = w.phases().at(-1);
  for (const task of w.tasksOf(extra)) await w.world.aiPmTask.update({ where: { id: task.id }, data: { status: "VERIFIED" } });
  await w.world.aiPmPhase.update({ where: { id: extra.id }, data: { status: "AWAITING_APPROVAL", approvalRequestedAt: w.now() } });
  await w.approve(w.phases().at(-1));
  assert.equal(w.quotes()[0].status, "done");
  assert.ok(w.outbox({ kind: "EXTRA_WORK", toRole: "CLIENT" }).some((row) => row.body === "Thank you for approving the extra work Logo."));
  assert.ok(w.outbox({ kind: "EXTRA_WORK", toRole: "FREELANCER" }).some((row) => /approved the extra work Logo/.test(row.body)));
  const [link] = w.links().filter((row) => Number(row.installment) === 2001);
  assert.ok(link.notes.workCheckedAt, "the expert's share for it counts once the work is checked");
  const part = payoutPart();
  assert.equal(part.planLabel, "Extra: Logo");
  assert.equal(part.clientAmount, 6500);
  assert.equal(part.amount, link.notes.expertShare, "the expert's share noted when it was paid");
  assert.equal(part.isEarned, true);
  assert.equal(part.status, "PAYABLE");
  assert.equal(w.phases()[1].status, "PENDING", "the plan's own parts are untouched");
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 0, "no plan payment is asked because of the extra part");
});

// ------------------------------------------------------------------ smaller, bigger

test("smaller version: the same row's Basic price, the old price is replaced; YES pays the Basic price", async () => {
  const { w } = await quoted();
  const before = w.toClient().length;
  await w.client("Can I get a smaller version?");
  const [basic] = newClientMessages(w, before);
  assert.equal(basic.kind, "EXTRA_WORK");
  assert.equal(
    basic.body,
    "Hi Priya, here is a smaller version of Logo. Price: ₹3,000 + ₹540 GST = ₹3,540. Usual time: 3 to 7 days. Reply YES to add it and we will send you the payment link. This price is valid for 7 days.\nIt includes: 1 logo idea, 1 round of changes."
  );
  assert.deepEqual(w.quotes().map((quote) => [quote.option, quote.status]), [["recommended", "replaced"], ["basic", "quoted"]]);
  await w.client("yes");
  const [link] = w.links().filter((row) => Number(row.installment) > 2000);
  assert.deepEqual([link.baseAmount, link.gstAmount, link.totalAmount], [3000, 540, 3540]);
});

test("bigger version: the same row's Premium price and what Premium includes", async () => {
  const { w } = await quoted();
  const before = w.toClient().length;
  await w.client("Can we get the premium version?");
  const [premium] = newClientMessages(w, before);
  assert.equal(
    premium.body,
    "Hi Priya, here is the premium version of Logo. Price: ₹9,000 + ₹1,620 GST = ₹10,620. Usual time: 3 to 7 days. Reply YES to add it and we will send you the payment link. This price is valid for 7 days.\nIt includes: 5 logo ideas, Changes until you love it, Brand colours."
  );
  assert.equal(w.quotes().at(-1).option, "premium");
  assert.equal(w.quotes().at(-1).base, LOGO_ROW.premium);
});

test("bigger version on a row without a Premium price: a manager joins, no price is made up", async () => {
  const { w } = await quoted({ table: priceTable({ withoutPremium: true }), rules: everyEventTo("ai") });
  const before = w.toClient().length;
  await w.client("Can we get the premium version?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  const [decision] = w.escalations("SCOPE_CHANGE");
  assert.ok(decision, "a decision");
  assert.equal(decision.status, "OPEN", "forced to the manager even though every event is set to AI only");
  assert.notEqual(decision.pmDecision, HANDLED_BY_AI);
  assert.match(decision.whatHappened, /no Premium price/);
  assert.equal(w.quotes().length, 1, "no new price");
  assert.equal(w.quotes()[0].status, "quoted", "the Recommended price still stands");
});

test("\"make the logo bigger\" after a price is a change, not the premium version", async () => {
  const { w } = await quoted();
  await w.client("Make the logo bigger please");
  assert.equal(w.quotes().length, 1);
  assert.equal(w.outbox({ kind: "EXTRA_WORK" }).length, 1);
});

// ------------------------------------------------------------------ no row, expiry

test("no row fits the new work: a holding reply and a decision for the manager, whatever Who handles each event says", async () => {
  const w = await ready({ rules: everyEventTo("ai") });
  const before = w.toClient().length;
  await w.client("How much extra to train my staff on using the site?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  const decision = w.escalations().find((row) => ["SCOPE_CHANGE", "MONEY"].includes(row.type));
  assert.ok(decision);
  assert.equal(decision.status, "OPEN");
  assert.notEqual(decision.pmDecision, HANDLED_BY_AI);
  assert.match(decision.decisionNeeded, /No row of the price table fits/);
  assert.equal(w.quotes().length, 0);

  const scope = await ready({ rules: everyEventTo("ai"), tagAs: SCOPE });
  await scope.client("Please also add a staff training session.");
  const [scopeDecision] = scope.escalations("SCOPE_CHANGE");
  assert.ok(scopeDecision, "the AI reader's SCOPE_CHANGE with no row: a decision");
  assert.equal(scopeDecision.status, "OPEN");
  assert.match(scopeDecision.decisionNeeded, /No row of the price table fits/);
});

test("work the project's own scope already names is not priced: a person checks the plan", async () => {
  const w = await ready();
  await w.world.project.update({ where: { id: w.people.project.id }, data: { description: "A website with a new logo and 5 pages" } });
  const before = w.toClient().length;
  await w.client("Can you also design a logo for us? What is the price?");
  const sent = newClientMessages(w, before);
  assert.deepEqual(kinds(sent), ["HOLDING"]);
  assert.equal(w.quotes().length, 0, "no price");
  const [decision] = w.escalations("MONEY");
  assert.ok(decision, "a Money decision");
  assert.match(decision.decisionNeeded, /the approved plan may already include it/);
});

test("the quote ends after its days: a late YES makes no link; the morning run marks it ended", async () => {
  const { w } = await quoted({ rules: { extrasQuoteDays: 3 } });
  assert.equal(w.quotes()[0].days, 3);
  await w.daily(WEEK.mon2);
  assert.equal(w.quotes()[0].status, "expired");
  await w.client("YES");
  assert.equal(w.links().filter((row) => Number(row.installment) > 2000).length, 0, "no link for an ended price");
  assert.equal(w.outbox({ kind: "EXTRA_WORK" }).length, 1, "only the first price");
  const tracker = buildPaymentTracker({ project: w.project(), plan: null, links: w.links(), aiProject: w.aiProject(), available: true, now: w.now() });
  assert.equal(tracker.extras[0].status, "expired");
});

test("a YES with no open price changes nothing", async () => {
  const w = await ready();
  await w.client("YES");
  assert.equal(w.links().filter((row) => Number(row.installment) > 2000).length, 0);
  assert.equal(w.outbox({ kind: "EXTRA_WORK" }).length, 0);
});
