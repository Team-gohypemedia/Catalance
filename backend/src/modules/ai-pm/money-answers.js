// Round 5 (P5): the AI answers payment questions from the project's own payment plan (AI PM Control → Rules →
// "The AI answers payment questions", on by default).
//
// A client's money message is split into its parts and each part gets an intent:
//   - answerable: what is paid ("status"), what is due next and when ("next"), the payment link ("link") and the
//     invoices ("invoice"). The answer is built by code from fixed texts (Messages → Payment answers) with the
//     amounts, dates and links of the payment plan, the open payment links and, for monthly services, the next
//     month. It goes out as MONEY_ANSWER: a fixed text, sent even when client messages are drafts (like the payment
//     reminders), and checked by the safety check with only the amount and payment-word rules skipped.
//   - never answered by the AI: a discount, a refund, cancelling, a price for new work (extras.js when Rules
//     "The AI prices extra work" is on) and anything else about money. These go to a person exactly as before
//     (engine.js handleMoney: holding reply + decision, gated by Rules → Who handles each event).
// A client who says they paid while the plan still shows the payment open gets the facts and a person checks.
// Nothing here ever reaches an AI prompt: amounts never come from the AI.

import { OUTBOX_KIND, SENDER_ROLE } from "./constants.js";
import { isMoneyMessage, isRefundRequest } from "./chat-reader.js";
import { splitMessageParts, wantsReply } from "./client-replies.js";
import { fillPlaceholders, hasOverride, noGstVars, noGstWords } from "./brain/messages.js"; // round 8 (P1): noGst*
import { MONEY_LOCAL_TEXTS } from "./brain/messages-money.js";
import { serviceKindOf } from "./brain/messages-payments.js";
import { formatRupees, installmentAmounts } from "./payments/payment-points.js";
import { extraNameOf, isExtraLink, isExtraPhase } from "./payments/extra-links.js";
import { OPEN_PERIOD_STATUSES, periodLinkInstallment, readProjectBilling } from "../projects/monthly-billing/billing-periods.js";
import { gstFor } from "../projects/project-payment-plan.js";

export const MONEY_INTENT = Object.freeze({
  STATUS: "status",
  NEXT: "next",
  LINK: "link",
  INVOICE: "invoice",
  DISCOUNT: "discount",
  REFUND: "refund",
  CANCEL: "cancel",
  EXTRA_PRICE: "extra_price",
  OTHER: "other",
});
export const ANSWERABLE_INTENTS = Object.freeze(new Set([MONEY_INTENT.STATUS, MONEY_INTENT.NEXT, MONEY_INTENT.LINK, MONEY_INTENT.INVOICE]));

const normalize = (text) =>
  String(text ?? "")
    .replace(/^\s*\[via WhatsApp\]\s*/i, "")
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

// Money words the deterministic reader does not know (Hindi script, bills and installments).
const MONEY_HINT_RE = /\b(bills?|receipts?|installments?|instalments?|kisht|kist|emi|gst|owe|owed)\b|भुगतान|पैसा|पैसे|पेमेंट|रुपये|रुपए|इनवॉइस|बिल|रसीद|किस्त/i;
const DISCOUNT_RE =
  /\b(discounts?|discounted|cheaper|concession|negotiat\w*|reduce(?:d)? (?:the )?(?:price|cost|amount|fee|rate)|lower (?:the )?(?:price|cost|amount|fee|rate)|best (?:price|rate)|last price|kam (?:kar|karo|kariye|kijiye|ho sakta|hoga|karenge|karo na)|kuch kam|rate kam|price kam)\b|छूट|डिस्काउंट|कम कर/i;
const CANCEL_RE = /\bcancel/i;
const INVOICE_RE = /\b(invoices?|bills?|receipts?|gst (?:bill|invoice|number|no))\b|इनवॉइस|बिल|रसीद/i;
// A price for new work: a price word with an "add / extra / another" word and no word about the plan's payments.
const PRICE_RE = /\b(how much|price|prices|pricing|cost|costs|charge|charges|kitna|kitne|kitni|rate|quote)\b|कितना|कितने|कीमत/i;
const NEW_WORK_RE = /\b(add|adding|extra|additional|another|also|new)\b|\bek aur\b|\baur ek\b|\bbhi\b|और एक|भी/i;
const PLAN_RE = /\b(next|installments?|instalments?|balance|remaining|due|baaki|baki|bacha|agla|agli|pending|paid|left|total|plan|owe)\b|अगला|अगली|बाकी/i;
// Words about paying this project ("how much do I pay", "what is the amount"): such a price question is about the plan.
const PAY_RE = /\b(pay|paying|payment|payments|amount|dena|dene|deni|paise|paisa|rupees|gst|project|order)\b|भुगतान|पैसे|पैसा|देना/i;
// "How much time will it take?" is about time, not money (unless a real price word is there too).
const TIME_RE = /\b(time|long|days?|weeks?|hours?|months?|der|samay|waqt)\b|समय|दिन/i;
const STRICT_PRICE_RE = /\b(price|prices|pricing|cost|costs|charge|charges|rate|quote|kitne ka|kitne ki|kitne mein|kitne me)\b|कीमत|कितने का|कितने की/i;
// What the plan can answer.
const STATUS_RE =
  /\b(paid|received|receive|got|payment (?:status|done|received|successful|confirm\w*)|kitna (?:diya|de diya|pay kiya|paid)|mil gaya|mila|mili)\b|भुगतान (?:हो गया|मिला)/i;
const NEXT_RE =
  /\b(next|due|balance|remaining|pending|baaki|baki|bacha|left|owe|kab|when|agla|agli|total|amount|how much|kitna|kitne|kitni|installments?|instalments?|kisht|kist)\b|अगला|अगली|बाकी|कब|कितना/i;
const LINK_RE = /\b(link|how (?:do|can|should) i pay|where (?:do|can|should) i pay|kaise pay|kahan pay|kaha pay|pay kaise|pay kahan)\b|लिंक/i;
// Payment details or secrets in the message (a UPI handle, an account number, a password): never answered by the AI.
const SENSITIVE_RE = /\b[\w.-]{2,}@[a-z]{2,}\b|\b(?:password|passcode|pwd|otp|ifsc|upi|account (?:number|no)|bank details?|card)\b|\b\d{9,}\b|पासवर्ड/i;
// The client says they paid (a person checks when the plan still shows the payment open).
// "How much have I paid?" and "Have I paid everything?" are questions, not a claim.
const CLAIMS_PAID_RE = /\b((?<!\b(?:have|did|much|what|if|when) )i (?:have |already )?paid|already paid|payment (?:done|made|sent|kar diya|kr diya)|transferred|paid (?:it|yesterday|today|already)|kar diya|kr diya|de diya|bhej diya)\b|भुगतान कर दिया/i;

/** The intent of one part of a client's message about money, or null (the part is not about money). */
export const classifyMoneyPart = (text) => {
  const value = normalize(text);
  if (!value) return null;
  // "How much for adding a logo also?" or "How much will a logo cost?": a price question that is not about the plan's payments.
  const asksPrice = PRICE_RE.test(value) && !(TIME_RE.test(value) && !STRICT_PRICE_RE.test(value));
  const priceForNewWork = asksPrice && !PLAN_RE.test(value) && (NEW_WORK_RE.test(value) || !PAY_RE.test(value));
  if (!isMoneyMessage(value) && !MONEY_HINT_RE.test(value) && !INVOICE_RE.test(value) && !priceForNewWork) return null;
  if (isRefundRequest(value)) return MONEY_INTENT.REFUND;
  if (SENSITIVE_RE.test(value)) return MONEY_INTENT.OTHER;
  if (CANCEL_RE.test(value)) return MONEY_INTENT.CANCEL;
  if (DISCOUNT_RE.test(value)) return MONEY_INTENT.DISCOUNT;
  if (INVOICE_RE.test(value)) return MONEY_INTENT.INVOICE;
  if (priceForNewWork) return MONEY_INTENT.EXTRA_PRICE;
  if (!wantsReply(text) && !/\?/.test(value)) return MONEY_INTENT.OTHER; // a statement ("I will pay tomorrow")
  if (LINK_RE.test(value)) return MONEY_INTENT.LINK;
  if (STATUS_RE.test(value)) return MONEY_INTENT.STATUS;
  if (NEXT_RE.test(value)) return MONEY_INTENT.NEXT;
  return MONEY_INTENT.OTHER;
};

/** A price question that clearly asks for new work ("also", "add", "extra"): no fitting price row → a manager. */
export const asksForNewWork = (text) => NEW_WORK_RE.test(normalize(text));

/**
 * The parts of a message with their intent ({ part, intent, newWork }; intent null = not about money). newWork: an
 * "extra_price" part that says it is new work ("also add a logo"), not only a price question ("how much is it?").
 */
export const moneyPartsOf = (text) => {
  const parts = splitMessageParts(text);
  const list = parts.length ? parts : [String(text ?? "").trim()].filter(Boolean);
  return list.map((part) => {
    const intent = classifyMoneyPart(part);
    return { part, intent, newWork: intent === MONEY_INTENT.EXTRA_PRICE && asksForNewWork(part) };
  });
};

export const claimsPaid = (text) => CLAIMS_PAID_RE.test(normalize(text));

const firstName = (person) => String(person?.fullName || person?.name || "").replace(/\s+/g, " ").trim().split(" ")[0] || "there";
const quoted = (name) => `"${String(name || "").replace(/\s+/g, " ").trim()}"`;

export const createMoneyAnswers = (api) => {
  const {
    logger = console,
    getPayments = () => null,
    paymentsPageUrl = () => "https://catalance.in/client/payments",
    loadMoney,
    billingStore = null,
    longDate = (value) => new Date(value).toDateString(),
    sendMessage,
    logChange,
    languageFor,
  } = api;

  const enabled = (ctx) => ctx?.rules?.moneyAnswers !== false;

  const payments = () => {
    try {
      const service = getPayments();
      return service && typeof service === "object" ? service : null;
    } catch {
      return null;
    }
  };

  const textFor = (ctx, key, vars = {}) => {
    const language = languageFor(ctx, SENDER_ROLE.CLIENT);
    const local = MONEY_LOCAL_TEXTS[key]?.[language];
    if (language !== "en" && local && !hasOverride(ctx.brain?.messages, key)) return fillPlaceholders(local, vars);
    return ctx.t(key, vars);
  };

  const clientLabel = (ctx) => {
    const { kind, local } = serviceKindOf({ serviceKey: ctx.aiProject.serviceKey, serviceType: ctx.project?.serviceType, title: ctx.project?.title });
    const key = `label.${kind}`;
    const language = languageFor(ctx, SENDER_ROLE.CLIENT);
    if (language !== "en" && local?.[language] && !hasOverride(ctx.brain?.messages, key)) return local[language];
    return ctx.t(key);
  };

  const pageUrl = () => {
    try {
      return String(paymentsPageUrl() || "").trim() || "https://catalance.in/client/payments";
    } catch {
      return "https://catalance.in/client/payments";
    }
  };

  /** When the next installment is due: the plan's own words in the client's language, else the part to approve. */
  const whenWords = (ctx, installment) => {
    const language = languageFor(ctx, SENDER_ROLE.CLIENT);
    const own = installment?.whenDue && typeof installment.whenDue === "object" ? installment.whenDue[language] : null;
    if (own && String(own).trim()) return String(own).trim().replace(/[.\s।]+$/, "");
    const n = Number(installment?.dueAfterCompletedPhases) || 0;
    const phase = ctx.phases.filter((item) => !isExtraPhase(item))[n - 1] || null;
    return textFor(ctx, "money.when_phase", { phase: phase ? quoted(phase.name) : `part ${n}` });
  };

  /** Plan, open links and the next month (monthly services). null when nothing can be read. */
  const factsFor = async (ctx) => {
    const { project = null, plan = null } = (await loadMoney(ctx)) || {};
    if (!project) return null;
    let links = [];
    const service = payments();
    if (typeof service?.listLinks === "function") {
      try {
        links = (await service.listLinks(project.id)) || [];
      } catch (error) {
        logger.warn?.("[AI PM] payment links not read for a payment answer:", error?.message || error);
      }
    }
    const open = links.filter((row) => row?.status === "CREATED" && row.shortUrl && (!row.expiresAt || new Date(row.expiresAt) > ctx.now));
    let nextMonth = null;
    if (readProjectBilling(project) && typeof billingStore?.listForProject === "function") {
      try {
        nextMonth = ((await billingStore.listForProject(project.id)) || []).find((period) => OPEN_PERIOD_STATUSES.includes(period.status)) || null;
      } catch (error) {
        logger.warn?.("[AI PM] months not read for a payment answer:", error?.message || error);
      }
    }
    return { project, plan, open, nextMonth };
  };

  const linkOf = (open, installment) => open.find((row) => Number(row.installment) === Number(installment))?.shortUrl || null;

  /** The lines of the answer for these intents (an empty list: the plan cannot answer). */
  const buildLines = (ctx, facts, intents) => {
    const { plan, open, nextMonth } = facts;
    const wantsStatus = [MONEY_INTENT.STATUS, MONEY_INTENT.NEXT, MONEY_INTENT.LINK].some((intent) => intents.has(intent));
    // round 8 (P1): a project billed without GST says "No GST: export of services" instead of "+ ₹0 GST"
    const noGstFor = (amounts) => noGstVars(amounts, () => noGstWords({ language: languageFor(ctx, SENDER_ROLE.CLIENT), overrides: ctx.brain?.messages, t: ctx.t }));
    const lines = [];
    const used = [];
    if (wantsStatus) {
      if (plan) {
        lines.push(textFor(ctx, "money.paid", { paid: formatRupees(plan.paidTotalWithGst), price: formatRupees(plan.totalAmountWithGst), ...noGstFor({ base: plan.totalAmount, gst: plan.gstTotalAmount }) }));
        used.push("paid");
        if (plan.isFullyPaid || plan.isSubadminBypassed) {
          lines.push(textFor(ctx, "money.all_paid"));
          used.push("all_paid");
        } else if (plan.nextUnpaidInstallment) {
          const next = plan.nextUnpaidInstallment;
          const amounts = installmentAmounts(next);
          const money = { amount: formatRupees(amounts.base), gst: formatRupees(amounts.gst), total: formatRupees(amounts.total), ...noGstFor(amounts) };
          if (plan.nextDueInstallment && Number(plan.nextDueInstallment.sequence) === Number(next.sequence)) {
            lines.push(textFor(ctx, "money.next_due", { ...money, link: linkOf(open, next.sequence) || pageUrl() }));
            used.push(`next_due:${next.sequence}`);
          } else {
            lines.push(textFor(ctx, "money.next_later", { ...money, when: whenWords(ctx, next) }));
            used.push(`next_later:${next.sequence}`);
          }
        }
      }
      if (nextMonth) {
        const amount = Math.round(Number(nextMonth.amount) || 0);
        const gst = Number.isFinite(Number(nextMonth.gstAmount)) ? Math.round(Number(nextMonth.gstAmount)) : gstFor(amount);
        lines.push(
          textFor(ctx, "money.month_next", {
            starts: longDate(nextMonth.startsOn),
            amount: formatRupees(amount),
            gst: formatRupees(gst),
            total: formatRupees(amount + gst),
            ...noGstFor({ base: amount, gst }),
            link: linkOf(open, periodLinkInstallment(nextMonth.periodNumber)) || pageUrl(),
          })
        );
        used.push(`month:${nextMonth.periodNumber}`);
      }
      for (const row of open.filter(isExtraLink)) {
        lines.push(textFor(ctx, "money.extra_open", { work: extraNameOf(row), total: formatRupees(row.totalAmount), link: row.shortUrl }));
        used.push(`extra:${row.installment}`);
      }
    }
    if (intents.has(MONEY_INTENT.INVOICE)) {
      lines.push(textFor(ctx, "money.invoice", { link: pageUrl() }));
      used.push("invoice");
    }
    return { lines, used };
  };

  /**
   * Answers the answerable parts of a client's money message. → { sent, claimedPaid, result } or null (Rules off,
   * nothing answerable, or the plan cannot answer: the message goes to a person as before).
   */
  const answer = async (ctx, message, parts) => {
    if (!enabled(ctx) || ctx.silent) return null;
    const intents = new Set((parts || []).map((part) => part.intent).filter((intent) => ANSWERABLE_INTENTS.has(intent)));
    if (!intents.size) return null;
    const facts = await factsFor(ctx);
    if (!facts) return null;
    const { lines, used } = buildLines(ctx, facts, intents);
    if (!lines.length) return null;
    const body = [textFor(ctx, "money.intro", { name: firstName(ctx.client), label: clientLabel(ctx) }), ...lines].join("\n");
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.MONEY_ANSWER,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id || message.senderId || null,
      composed: { subject: ctx.t("subject.money", { title: ctx.project?.title || "Your project" }), body },
      dedupeKey: `money:answer:${message.id}`,
    });
    const sent = Boolean(result) && !result.skipped;
    const plan = facts.plan;
    const claimedPaid = claimsPaid(message.content) && Boolean(plan) && !plan.isFullyPaid && !plan.isSubadminBypassed;
    logChange(ctx, { entity: "money_answer", messageId: message.id, intents: [...intents], lines: used, status: result?.status || result?.outbox?.status || null, ...(result?.skipped ? { skipped: result.skipped } : {}) });
    return { sent, claimedPaid, result };
  };

  return { enabled, answer, factsFor };
};
