// Round 5 (P5): paid extra work (AI PM Control → Rules → "The AI prices extra work", off by default).
//
// Decision 1 of the senior's review: the AI adds paid extra work only after the client says yes, and only when the
// team switched it on. Decision 3: the AI quotes the matched price row's Recommended price + 18% GST, because it
// covers everything the client asked for. Each price row also has a Basic price (the basic version) and, when the
// team filled it in, a Premium price (the premium version): a client who asks for a smaller version gets the Basic
// price, one who asks for a bigger or premium version gets the Premium price (same quote, YES and link flow; the
// client's choice is what gets paid). A row without a Premium price sends a "bigger" ask to a person.
//
//   1. A client asks for something outside the plan (SCOPE_CHANGE, or a price question about new work): the request
//      is matched to a row of the price table (Admin → WhatsApp Sales Bot → Price table), the project's own
//      service first, then any row. Rows billed by the month are never quoted. No row fits → a person decides.
//   2. The quote is a fixed text (Messages → Extra work) with the amounts from the row. It is kept in the AI
//      project's settings (settings.extras.quotes) and ends after Rules "A quote for extra work is valid for" days.
//   3. The client replies YES: a Razorpay link (project_payment_links, installment 2000 + n, label "Extra: <work>")
//      goes out in a fixed text. Nothing else changes yet.
//   4. The link is paid (webhook → extra-links.js recordProjectExtraPayment → engine.runExtras, or any later run):
//      a new part "Extra: <work>" is added with its tasks, due within the row's usual time; the expert is told (no
//      money: their share is in their earnings) and the client is thanked. Project.spent grows by the base amount
//      once the plan itself is fully paid (extra-links.js settleExtraSpent).
//   5. The client approves the extra part like any other part (payment-points.js afterApproval → afterApproved).
//
// Amounts only ever come from the price row: the AI never writes or changes one.

import { ESCALATION_TYPE, OUTBOX_KIND, PHASE_STATUS, SENDER_ROLE, TASK_STATUS, WAITING_ON } from "./constants.js";
import { fillPlaceholders, hasOverride, noGstVars, noGstWords } from "./brain/messages.js"; // round 8 (P1): noGst*
import { MONEY_LOCAL_TEXTS } from "./brain/messages-money.js";
import { safeQuote, shortDate } from "./escalations.js";
import { HOLD } from "./client-replies.js";
import { EVENT, HANDLING } from "./event-handling.js";
import { EXTRA_PHASE_PREFIX, extraAmounts, extraLinkInstallment, extraNumberOfLink, isExtraLink, isExtraPhase, settleExtraSpent } from "./payments/extra-links.js";
import { formatRupees } from "./payments/payment-points.js";
import { pickRow, rowPrices, rowsFor, toPriceService } from "../whatsapp-agent/sales/pricing.js";
import { DEFAULT_PRICE_ROWS } from "../whatsapp-agent/sales/constants.js";

export const EXTRA_OPTION = Object.freeze({ BASIC: "basic", RECOMMENDED: "recommended", PREMIUM: "premium" });
export const QUOTE_STATUS = Object.freeze({
  QUOTED: "quoted", // waiting for the client's YES
  LINK_SENT: "link_sent", // the client said yes; the link waits to be paid
  PAID: "paid", // paid: the extra part and its tasks are in the plan
  DONE: "done", // the client approved the extra part
  EXPIRED: "expired", // no YES within the days in Rules
  REPLACED: "replaced", // a newer quote (another version) replaced it
  CLOSED: "closed", // the link was cancelled or expired before it was paid
  FAILED: "failed", // the link could not be made: a person was asked
});
const OPEN_STATUSES = [QUOTE_STATUS.QUOTED, QUOTE_STATUS.LINK_SENT];
const MAX_QUOTES = 20;
const MAX_TASKS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

const clean = (value) => String(value ?? "").replace(/^\s*\[via WhatsApp\]\s*/i, "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLowerCase();
const wordsOf = (value) => lower(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const firstName = (person) => String(person?.fullName || person?.name || "").replace(/\s+/g, " ").trim().split(" ")[0] || "there";
const toInt = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
};

// ------------------------------------------------------------------ matching a request to a price row

// Words of a row's scenario that say nothing about the kind of work ("Business website, 5 to 8 pages").
const SCENARIO_STOP = new Set(
  "a an and or of to for the with up on off in by per page pages site sites website websites web one two three small system full existing business monthly month based extra".split(" ")
);
const scenarioWords = (row) => wordsOf(row?.scenario).filter((word) => word.length >= 3 && !SCENARIO_STOP.has(word) && !/^\d+$/.test(word));

/** How many distinctive words of the row's scenario the request uses. */
export const scenarioOverlap = (row, text) => {
  const said = new Set(wordsOf(text));
  return scenarioWords(row).filter((word) => said.has(word) || said.has(`${word}s`) || (word.endsWith("s") && said.has(word.slice(0, -1)))).length;
};

const isMonthly = (row) => String(row?.unit || "one_time") === "month";
const tableRowsOf = (table) => (Array.isArray(table) ? table : Array.isArray(table?.rows) ? table.rows : DEFAULT_PRICE_ROWS);

/** The project's own price service ("website", "branding", ...) from its service key, type and title, or null. */
export const projectPriceService = (table, { serviceKey = "", serviceType = "", title = "" } = {}) => {
  const words = `${serviceKey || ""} ${serviceType || ""} ${title || ""}`.replace(/[_-]+/g, " ");
  return pickRow(table, { text: words })?.service || toPriceService(serviceKey) || null;
};

/**
 * The price row that fits a request for extra work, or null (a person decides). Only rows billed once. A row fits
 * when the request names its kind of work: a service rule of the sales price table (a logo, a store, an app on a
 * website project), a specific row rule ("redesign", "Shopify"), or the distinctive words of the row's scenario.
 * The project's own service comes first. A request that only names the project's own service ("add a page to the
 * website") fits no row: quoting a whole new website for it would be wrong.
 */
export const matchExtraRow = (table, { text = "", projectService = null } = {}) => {
  const request = lower(text);
  if (!request) return null;
  const own = toPriceService(projectService);
  const inferred = pickRow(table, { text: request });
  if (inferred && !isMonthly(inferred)) {
    const fallback = pickRow(table, { service: inferred.service, text: "" });
    const specific = inferred.id !== fallback?.id || scenarioOverlap(inferred, request) > 0 || (own && inferred.service !== own);
    if (specific) return inferred;
  }
  const scored = tableRowsOf(table)
    .filter((row) => row && !isMonthly(row))
    .map((row) => ({ row, score: scenarioOverlap(row, request), same: own && row.service === own ? 1 : 0 }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.same - a.same || b.score - a.score);
  return scored[0]?.row || null;
};

// ------------------------------------------------------------------ which version the client wants

const SMALLER_RE = /\b(smaller|simpler|cheaper|basic|simple|minimal|lighter|chhota|chota|chhoti|choti|sasta|sasti)\b|छोटा|छोटी|सस्ता|बेसिक/i;
const BIGGER_RE = /\b(bigger|premium|advanced|deluxe|pro version|full version|top version|bada|badi|bara)\b|बड़ा|बड़ी|प्रीमियम/i;
const EXPLICIT_RE = /\b(basic|premium)\b|बेसिक|प्रीमियम/i;
const VERSION_RE = /\b(version|option|package|plan|one|wala|vala|wali|vali)\b|वर्ज़न|वाला|वाली/i;

/**
 * "basic" | "premium" | null: the version a client message asks for. "Make the logo bigger" is a change, not a
 * version: a size word counts only with "version", "option", "package", "one" or an explicit Basic / Premium.
 */
export const versionAsked = (text) => {
  const value = lower(text);
  if (!value) return null;
  const explicit = EXPLICIT_RE.test(value);
  if (!explicit && !VERSION_RE.test(value)) return null;
  if (BIGGER_RE.test(value)) return EXTRA_OPTION.PREMIUM;
  if (SMALLER_RE.test(value)) return EXTRA_OPTION.BASIC;
  return null;
};

/** Base price of a row for a version: Recommended (decision 3), Basic, or Premium (null when the row has none). */
export const optionPrice = (row, option = EXTRA_OPTION.RECOMMENDED) => {
  if (!row) return null;
  const prices = rowPrices(row);
  if (option === EXTRA_OPTION.BASIC) return prices.basic;
  if (option === EXTRA_OPTION.PREMIUM) {
    const low = Math.max(0, toInt(row.low) ?? 0);
    const high = Math.max(low, toInt(row.high) ?? 0);
    const premium = toInt(row.premium);
    return premium !== null && premium >= low && premium <= high && premium > prices.recommended ? premium : null;
  }
  return prices.recommended;
};

/** What the chosen version includes (the row's own list), or []. */
export const optionItems = (row, option = EXTRA_OPTION.RECOMMENDED) => {
  const list = row?.includes?.[option];
  return Array.isArray(list) ? list.map((item) => clean(item)).filter(Boolean) : [];
};

/** Days of the row's usual time ("3 to 7 days" → 7, "2 to 3 weeks" → 21, "Same or next day" → 1); default 7. */
export const usualDays = (time) => {
  const value = lower(time);
  if (!value) return 7;
  if (/same day|next day|same or next/.test(value)) return 1;
  const numbers = [...value.matchAll(/\d+/g)].map((match) => Number(match[0])).filter((n) => n > 0);
  const top = numbers.length ? Math.max(...numbers) : 1;
  if (/week/.test(value)) return Math.min(top * 7, 120);
  if (/month/.test(value)) return Math.min(top * 30, 120);
  if (/day/.test(value)) return Math.min(top, 120);
  return 7;
};

// ------------------------------------------------------------------ the client's YES

const YES_WORDS = new Set(["yes", "yess", "yesss", "yeah", "yep", "yup", "haan", "han", "haa", "ha", "confirm", "confirmed", "हाँ", "हां"]);
const ADD_RE = /\b(add it|add this|add kar|add karo|add kardo|add kar do|add kijiye|go ahead|please add|do it|kar do|kardo|karo)\b|जोड़ दो|जोड़ दीजिए/i;
const NO_RE = /\b(no|not|nahi|nahin|mat|dont|don't|later|baad|wait|ruko)\b|नहीं|बाद/i;
const EXTRA_WORD_RE = /\b(add|extra|quote|price|link)\b/i;

/** The client says yes to a quote: a short message that starts with yes (or says "add it") and says no "not". */
export const isYesToQuote = (text) => {
  const value = lower(text).replace(/[!.,]+/g, " ").trim();
  if (!value) return false;
  const words = value.split(/\s+/);
  if (words.length > 8 || NO_RE.test(value)) return false;
  return YES_WORDS.has(words[0]) || (words[0] === "ji" && YES_WORDS.has(words[1] || "")) || ADD_RE.test(value);
};

// ------------------------------------------------------------------ the module

export const createExtras = (api) => {
  const {
    prisma,
    logger = console,
    getPayments = () => null,
    getPriceTable = async () => null,
    sendMessage,
    raiseEscalation,
    sendHolding,
    logChange,
    languageFor,
  } = api;

  const enabled = (ctx) => ctx?.rules?.extrasEnabled === true;

  const payments = () => {
    try {
      const service = getPayments();
      return service && typeof service === "object" ? service : null;
    } catch {
      return null;
    }
  };

  const priceTable = async () => {
    try {
      const table = await getPriceTable();
      return table && (Array.isArray(table) || Array.isArray(table.rows)) ? table : null;
    } catch (error) {
      logger.warn?.("[AI PM] price table not read; the built-in table is used:", error?.message || error);
      return null;
    }
  };

  // The state is read once per run: later calls in the same run get the same object, so a quote changed by one step
  // (accept, requote) is the one that gets saved.
  const ready = new WeakSet();
  const stateOf = (ctx) => {
    if (ctx.settings.extras && ready.has(ctx.settings.extras)) return ctx.settings.extras;
    const current = ctx.settings.extras && typeof ctx.settings.extras === "object" ? ctx.settings.extras : {};
    const state = {
      nextNumber: Math.max(1, Number(current.nextNumber) || 1),
      quotes: Array.isArray(current.quotes) ? current.quotes.map((quote) => ({ ...quote })) : [],
    };
    ready.add(state);
    ctx.settings.extras = state;
    return state;
  };
  const hasQuotes = (ctx) => Array.isArray(ctx.settings?.extras?.quotes) && ctx.settings.extras.quotes.length > 0;

  const textFor = (ctx, key, vars, toRole = SENDER_ROLE.CLIENT) => {
    const language = languageFor(ctx, toRole);
    const local = MONEY_LOCAL_TEXTS[key]?.[language];
    if (language !== "en" && local && !hasOverride(ctx.brain?.messages, key)) return fillPlaceholders(local, vars);
    return ctx.t(key, vars);
  };
  const subject = (ctx) => ctx.t("subject.extra", { title: ctx.project?.title || "Your project" });

  const toClient = (ctx, { key, vars, dedupeKey, extraLines = [] }) =>
    sendMessage(ctx, {
      kind: OUTBOX_KIND.EXTRA_WORK,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed: { subject: subject(ctx), body: [textFor(ctx, key, vars), ...extraLines].filter(Boolean).join("\n") },
      dedupeKey,
    });

  const toExpert = (ctx, { key, vars, dedupeKey }) =>
    sendMessage(ctx, {
      kind: OUTBOX_KIND.EXTRA_WORK,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed: { subject: subject(ctx), body: textFor(ctx, key, vars, SENDER_ROLE.FREELANCER) },
      dedupeKey,
    });

  const isOpen = (ctx, quote) => {
    if (!OPEN_STATUSES.includes(quote?.status)) return false;
    return quote.status !== QUOTE_STATUS.QUOTED || !quote.expiresAt || new Date(quote.expiresAt) > ctx.now;
  };

  /** Quotes past their days end (no message: the client asks again). */
  const expire = (ctx, state) => {
    for (const quote of state.quotes) {
      if (quote.status === QUOTE_STATUS.QUOTED && quote.expiresAt && new Date(quote.expiresAt) <= ctx.now) {
        quote.status = QUOTE_STATUS.EXPIRED;
        quote.endedAt = ctx.now.toISOString();
        logChange(ctx, { entity: "extra_work", id: quote.id, set: { status: quote.status }, why: `no YES within ${quote.days || "the"} days` });
      }
    }
  };

  const latestQuoted = (ctx, state) =>
    [...state.quotes].reverse().find((quote) => quote.status === QUOTE_STATUS.QUOTED && isOpen(ctx, quote)) || null;

  const vars = (ctx, quote) => {
    const amounts = extraAmounts(quote.base, ctx.project || undefined); // round 8 (B4): no GST on an export project
    return {
      name: firstName(ctx.client),
      work: quote.work,
      amount: formatRupees(amounts.base),
      gst: formatRupees(amounts.gst),
      total: formatRupees(amounts.total),
      time: quote.time || "",
      days: String(quote.days || ""),
      // round 8 (P1): a project billed without GST says "No GST: export of services" instead of "+ ₹0 GST"
      ...noGstVars(amounts, () => noGstWords({ language: languageFor(ctx, SENDER_ROLE.CLIENT), overrides: ctx.brain?.messages, t: ctx.t })),
    };
  };

  const QUOTE_KEY = { [EXTRA_OPTION.RECOMMENDED]: "extra.quote", [EXTRA_OPTION.BASIC]: "extra.quote_basic", [EXTRA_OPTION.PREMIUM]: "extra.quote_premium" };

  const sendQuote = async (ctx, message, quote) => {
    const items = Array.isArray(quote.items) ? quote.items : [];
    const result = await toClient(ctx, {
      key: QUOTE_KEY[quote.option] || "extra.quote",
      vars: vars(ctx, quote),
      extraLines: items.length ? [textFor(ctx, "extra.includes", { items: items.join(", ") })] : [],
      dedupeKey: `extra:quote:${quote.id}`,
    });
    quote.outboxId = result?.outbox?.id || result?.id || null;
    if (result?.skipped) quote.skipped = result.skipped;
    return result;
  };

  /** A new quote for `row` in the version `option` (null when the row has no price for it). */
  const newQuote = (ctx, message, { row, option, request }) => {
    const base = optionPrice(row, option);
    if (!base || base <= 0) return null;
    const days = Math.max(1, Number(ctx.rules?.extrasQuoteDays) || 7);
    const id = `q${ctx.now.getTime().toString(36)}${String(message?.id || "").slice(-6)}${ctx.settings?.extras?.quotes?.length || 0}`; // unique per quote
    return {
      id,
      status: QUOTE_STATUS.QUOTED,
      rowId: row.id || null,
      service: row.service || null,
      work: clean(row.scenario) || "extra work",
      option,
      base: extraAmounts(base).base,
      time: clean(row.time),
      items: optionItems(row, option).slice(0, MAX_TASKS),
      days,
      request: request ? safeQuote(request, 300) : null,
      messageId: message?.id || null,
      quotedAt: ctx.now.toISOString(),
      expiresAt: new Date(ctx.now.getTime() + days * DAY_MS).toISOString(),
    };
  };

  /** The project's own scope (title, description, deliverables, proposal) names the row's kind of work. */
  const scopeNames = (ctx, row) => {
    const words = scenarioWords(row);
    if (!words.length) return false;
    const project = ctx.project || {};
    const scope = [project.title, project.description, project.featuresDeliverables, project.proposalJson]
      .map((value) => (value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "")))
      .join(" ");
    return scenarioOverlap(row, scope) > 0;
  };

  const remember = (state, quote) => {
    state.quotes = [...state.quotes, quote].slice(-MAX_QUOTES);
  };

  /**
   * A client's request for work outside the plan. → { quoted: true, quote, usedWhole } when a price went out, or
   * { quoted: false, reason } ("off", "no_row", "no_premium", "maybe_in_plan", "takeover") and the engine asks a
   * person. `text` is the part of the message that asks for the price; `wholeText` (the whole message) is matched
   * when the part names no work ("Can you also design a logo? What is the price?"): usedWhole tells the engine the
   * whole message was the ask. outsidePlan: the AI reader already checked the request against the approved proposal
   * (SCOPE_CHANGE); otherwise a row whose kind of work the project's own scope names is not quoted (the plan may
   * already include it: a person checks).
   */
  const tryQuote = async (ctx, message, { text = null, wholeText = null, outsidePlan = false } = {}) => {
    if (!enabled(ctx)) return { quoted: false, reason: "off" };
    if (ctx.silent) return { quoted: false, reason: "takeover" };
    const part = clean(text ?? message?.content);
    const whole = clean(wholeText);
    const table = await priceTable();
    const projectService = projectPriceService(table, { serviceKey: ctx.aiProject?.serviceKey, serviceType: ctx.project?.serviceType, title: ctx.project?.title });
    let row = matchExtraRow(table, { text: part, projectService });
    let usedWhole = false;
    if (!row && whole && whole !== part) {
      row = matchExtraRow(table, { text: whole, projectService });
      usedWhole = Boolean(row);
    }
    const request = usedWhole ? whole : part;
    if (!row) {
      logChange(ctx, { entity: "extra_work", messageId: message?.id || null, note: "no row of the price table fits this request: a person decides" });
      return { quoted: false, reason: "no_row" };
    }
    if (!outsidePlan && scopeNames(ctx, row)) {
      logChange(ctx, { entity: "extra_work", messageId: message?.id || null, rowId: row.id, note: `the project's scope mentions "${row.scenario}": the plan may already include it, a person decides` });
      return { quoted: false, reason: "maybe_in_plan", row };
    }
    const option = versionAsked(request) || EXTRA_OPTION.RECOMMENDED;
    const state = stateOf(ctx);
    expire(ctx, state);
    const quote = newQuote(ctx, message, { row, option, request });
    if (!quote) {
      logChange(ctx, { entity: "extra_work", messageId: message?.id || null, rowId: row.id, note: `the row "${row.scenario}" has no ${option} price: a person decides` });
      return { quoted: false, reason: option === EXTRA_OPTION.PREMIUM ? "no_premium" : "no_price", row };
    }
    for (const old of state.quotes) {
      if (old.status === QUOTE_STATUS.QUOTED && old.rowId === quote.rowId) {
        old.status = QUOTE_STATUS.REPLACED;
        old.endedAt = ctx.now.toISOString();
      }
    }
    remember(state, quote);
    await sendQuote(ctx, message, quote);
    logChange(ctx, { entity: "extra_work", id: quote.id, action: "quoted", rowId: quote.rowId, option: quote.option, base: quote.base, why: "the client asked for work outside the plan (price table)" });
    return { quoted: true, quote, usedWhole };
  };

  /** The client asks for the smaller or bigger version of the open quote: the same row's Basic or Premium price. */
  const requote = async (ctx, message, quote, option) => {
    const table = await priceTable();
    const row = rowsFor(table, quote.service).find((item) => item.id === quote.rowId) || tableRowsOf(table).find((item) => item?.id === quote.rowId) || null;
    const state = stateOf(ctx);
    const next = row ? newQuote(ctx, message, { row, option, request: quote.request }) : null;
    if (!next) {
      // No Premium price on the row (or the row was removed): a person decides, as for any request no row fits.
      const held = await sendHolding(ctx, message, HOLD.NEW_REQUEST);
      await raiseEscalation(ctx, {
        type: ESCALATION_TYPE.SCOPE_CHANGE,
        eventKey: EVENT.OUTSIDE_PLAN,
        handling: HANDLING.MANAGER, // the AI cannot act on it: a manager joins
        dedupeKey: `extra:version:${message.id}`,
        title: `Client wants another version of extra work on ${ctx.project.title}`,
        whatHappened: `The client was quoted "${quote.work}" from the price table and now asks: "${safeQuote(message.content)}". ${row ? `The price row has no ${option === EXTRA_OPTION.PREMIUM ? "Premium" : "Basic"} price.` : "The price row is no longer in the price table."}`,
        triedSoFar: held && !held.skipped ? "Sent the client a short holding reply (a person will reply)." : "The AI did not send another price.",
        decisionNeeded: "Please reply to the client with a price yourself, or add a Premium price to the row in WhatsApp Sales Bot, Price table.",
        sourceMessageId: message.id,
      });
      return { stop: true };
    }
    quote.status = QUOTE_STATUS.REPLACED;
    quote.endedAt = ctx.now.toISOString();
    remember(state, next);
    await sendQuote(ctx, message, next);
    logChange(ctx, { entity: "extra_work", id: next.id, action: "quoted", rowId: next.rowId, option: next.option, base: next.base, why: `the client asked for the ${option === EXTRA_OPTION.PREMIUM ? "bigger" : "smaller"} version` });
    return { stop: true };
  };

  /** A plain "yes" belongs to the quote unless a newer approval request is waiting for the client. */
  const yesIsForQuote = (ctx, quote, text) => {
    if (EXTRA_WORD_RE.test(lower(text))) return true;
    const quotedAt = new Date(quote.quotedAt).getTime();
    return !ctx.phases.some((phase) => phase.status === PHASE_STATUS.AWAITING_APPROVAL && phase.approvalRequestedAt && new Date(phase.approvalRequestedAt).getTime() > quotedAt);
  };

  const nextNumber = async (ctx, state) => {
    let number = state.nextNumber;
    const service = payments();
    try {
      const rows = (await service?.listLinks?.(ctx.aiProject.projectId)) || [];
      for (const row of rows) {
        const n = extraNumberOfLink(row);
        if (n !== null && n >= number) number = n + 1;
      }
    } catch {
      // the saved counter is used
    }
    return number;
  };

  const linkFailed = async (ctx, message, quote, reason) => {
    quote.status = QUOTE_STATUS.FAILED;
    quote.endedAt = ctx.now.toISOString();
    quote.failure = String(reason || "").slice(0, 200);
    logChange(ctx, { entity: "extra_work", id: quote.id, action: "link_failed", error: quote.failure });
    const held = await sendHolding(ctx, message, HOLD.MONEY);
    await raiseEscalation(ctx, {
      type: ESCALATION_TYPE.OTHER,
      eventKey: EVENT.OUTSIDE_PLAN,
      handling: HANDLING.MANAGER, // the AI cannot act on it: a manager joins
      dedupeKey: `extra:link:${quote.id}`,
      title: `Client said yes to extra work on ${ctx.project.title}, but no payment link was made`,
      whatHappened: `The client said yes to "${quote.work}" (${formatRupees(extraAmounts(quote.base, ctx.project || undefined).total)} with GST, from the price table), but the payment link could not be made: ${quote.failure || "the payment links are not available"}.`,
      triedSoFar: held && !held.skipped ? "Sent the client a short holding reply (a person will reply)." : "Nothing was added to the project.",
      decisionNeeded: "Please take the payment for this extra work yourself, then add its tasks on the project page.",
      sourceMessageId: message.id,
    });
    return { stop: true };
  };

  const accept = async (ctx, message, quote) => {
    const state = stateOf(ctx);
    const service = payments();
    if (!service?.ensureExtraLink) return linkFailed(ctx, message, quote, "the payment links are not available");
    const number = await nextNumber(ctx, state);
    let link;
    try {
      link = await service.ensureExtraLink({
        projectId: ctx.aiProject.projectId,
        number,
        label: quote.work,
        baseAmount: quote.base,
        customer: { name: ctx.client?.fullName || "", email: ctx.client?.email || "", phone: ctx.client?.phoneNumber || ctx.client?.phone || "" },
        createdById: null,
        projectTitle: ctx.project?.title || null,
        quoteId: quote.id,
      });
    } catch (error) {
      return linkFailed(ctx, message, quote, error?.message || error);
    }
    if (!link?.url) return linkFailed(ctx, message, quote, link?.fallback === "no_razorpay" ? "Razorpay is not set up" : "the payment links table is not ready");
    state.nextNumber = number + 1;
    Object.assign(quote, {
      status: QUOTE_STATUS.LINK_SENT,
      number,
      installment: extraLinkInstallment(number),
      linkId: link.link?.id || null,
      url: link.url,
      acceptedAt: ctx.now.toISOString(),
      acceptMessageId: message.id,
    });
    const result = await toClient(ctx, { key: "extra.link", vars: { ...vars(ctx, quote), link: link.url }, dedupeKey: `extra:link:${quote.id}` });
    const row = result?.outbox || (result?.id ? result : null);
    if (quote.linkId && row?.status === "SENT" && typeof service.markSent === "function") {
      await Promise.resolve(service.markSent(quote.linkId, { at: row.sentAt || ctx.now })).catch(() => null);
    }
    logChange(ctx, { entity: "extra_work", id: quote.id, action: "link_sent", installment: quote.installment, status: row?.status || null, ...(result?.skipped ? { skipped: result.skipped } : {}) });
    return { stop: true };
  };

  /**
   * Every client message first (engine.handleMessage): a YES to the open quote, or a smaller / bigger version of
   * it. → { stop: true } when the message was about the quote, else null (handled as before).
   */
  const onClientReply = async (ctx, message) => {
    if (!enabled(ctx) || ctx.silent || message?.senderRole !== SENDER_ROLE.CLIENT || !hasQuotes(ctx)) return null;
    const state = stateOf(ctx);
    expire(ctx, state);
    const quote = latestQuoted(ctx, state);
    if (!quote) return null;
    const text = clean(message.content);
    if (isYesToQuote(text) && yesIsForQuote(ctx, quote, text)) return accept(ctx, message, quote);
    const option = wordsOf(text).length <= 25 ? versionAsked(text) : null;
    if (option && option !== quote.option) return requote(ctx, message, quote, option);
    return null;
  };

  // ------------------------------------------------------------------ paid: the extra part and its tasks

  const addExtraPart = async (ctx, quote) => {
    const sopPhaseId = `${EXTRA_PHASE_PREFIX}${quote.id}`;
    const dueDate = new Date(ctx.now.getTime() + usualDays(quote.time) * DAY_MS);
    let phase = ctx.phases.find((item) => item.sopPhaseId === sopPhaseId) || null;
    if (!phase) {
      const order = ctx.phases.reduce((max, item) => Math.max(max, Number(item.order) || 0), 0) + 1;
      phase = await prisma.aiPmPhase.create({
        data: { aiProjectId: ctx.aiProject.id, sopPhaseId, name: `Extra: ${quote.work}`.slice(0, 190), order, dueDate, status: PHASE_STATUS.IN_PROGRESS, weeklyTargets: [] },
      });
      ctx.phases.push(phase);
      logChange(ctx, { entity: "phase", id: phase.id, name: phase.name, set: { status: phase.status, order }, why: `the client paid for extra work (${quote.installment ? `link ${quote.installment}` : quote.id})` });
    }
    if (!ctx.tasks.some((task) => task.phaseId === phase.id)) {
      const titles = (quote.items?.length ? quote.items : [quote.work]).slice(0, MAX_TASKS);
      let order = ctx.tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), 0);
      for (const title of titles) {
        order += 1;
        const task = await prisma.aiPmTask.create({
          data: {
            aiProjectId: ctx.aiProject.id,
            phaseId: phase.id,
            sopTaskKey: null,
            title: `Extra: ${clean(title)}`.slice(0, 190),
            description: quote.request ? `Paid extra work. The client asked: "${quote.request}"` : "Paid extra work.",
            order,
            dueDate,
            status: TASK_STATUS.TODO,
            waitingOn: WAITING_ON.FREELANCER,
          },
        });
        ctx.tasks.push(task);
        logChange(ctx, { entity: "task", id: task.id, title: task.title, set: { status: task.status }, why: "paid extra work" });
      }
    }
    return { phase, dueDate };
  };

  const onPaid = async (ctx, quote) => {
    const { phase, dueDate } = await addExtraPart(ctx, quote);
    Object.assign(quote, { status: QUOTE_STATUS.PAID, paidAt: ctx.now.toISOString(), phaseId: phase.id, dueDate: dueDate.toISOString() });
    const date = shortDate(dueDate);
    await toClient(ctx, { key: "extra.paid", vars: { ...vars(ctx, quote), date }, dedupeKey: `extra:paid:${quote.id}` });
    await toExpert(ctx, {
      key: "extra.expert",
      vars: { name: firstName(ctx.freelancer), project: `the ${String(ctx.project?.title || "project").trim()}`, work: quote.work, date },
      dedupeKey: `extra:expert:${quote.id}`,
    });
    logChange(ctx, { entity: "extra_work", id: quote.id, action: "paid", phaseId: phase.id, installment: quote.installment || null });
  };

  /**
   * Any run (sweep, morning run, the webhook's runExtras): quotes past their days end; paid links add the extra part
   * and its tasks; closed links end their quote; extras paid while the plan was open are counted in Project.spent
   * once the plan is fully paid. Cheap when the project has no quotes.
   */
  const reconcile = async (ctx) => {
    if (!hasQuotes(ctx)) return { skipped: "no_quotes" };
    const state = stateOf(ctx);
    expire(ctx, state);
    const waiting = state.quotes.filter((quote) => quote.status === QUOTE_STATUS.LINK_SENT);
    const service = payments();
    if (waiting.length && service?.listLinks) {
      if (service.isAvailable?.()) {
        try {
          await service.syncOpenLinks?.(ctx.aiProject.projectId);
        } catch (error) {
          logger.warn?.("[AI PM] extra work link check failed:", error?.message || error);
        }
      }
      let rows = [];
      try {
        rows = ((await service.listLinks(ctx.aiProject.projectId)) || []).filter(isExtraLink);
      } catch (error) {
        logger.warn?.("[AI PM] extra work links not read:", error?.message || error);
      }
      for (const quote of waiting) {
        const row = rows.find((item) => (quote.linkId && item.id === quote.linkId) || item.notes?.extraQuoteId === quote.id) || rows.find((item) => Number(item.installment) === Number(quote.installment) && item.status === "PAID");
        if (!row) continue;
        if (row.status === "PAID" && row.notes?.recordState === "recorded") {
          if (ctx.silent) continue; // a person has the chat: the part is added when the AI is back
          await onPaid(ctx, quote);
        } else if (["CANCELLED", "EXPIRED", "FAILED"].includes(row.status)) {
          quote.status = QUOTE_STATUS.CLOSED;
          quote.endedAt = ctx.now.toISOString();
          logChange(ctx, { entity: "extra_work", id: quote.id, set: { status: quote.status }, why: `the payment link is ${String(row.status).toLowerCase()}` });
        }
      }
    }
    if (state.quotes.some((quote) => [QUOTE_STATUS.PAID, QUOTE_STATUS.DONE].includes(quote.status))) {
      try {
        const settled = await settleExtraSpent({ prisma, projectId: ctx.aiProject.projectId, now: () => ctx.now, logger });
        if (settled.counted) logChange(ctx, { entity: "extra_work", action: "counted_in_revenue", count: settled.counted, why: "the project's payment plan is fully paid" });
      } catch (error) {
        logger.warn?.("[AI PM] extra work revenue not settled:", error?.message || error);
      }
    }
    return { quotes: state.quotes.length };
  };

  /** The client approved an extra part (payment-points.js afterApproval): thanks, and the link row notes the check. */
  const afterApproved = async (ctx, phase) => {
    if (!isExtraPhase(phase)) return null;
    const state = stateOf(ctx);
    const quote = state.quotes.find((item) => item.phaseId === phase.id || `${EXTRA_PHASE_PREFIX}${item.id}` === phase.sopPhaseId) || null;
    const work = quote?.work || String(phase.name || "").replace(/^extra:\s*/i, "");
    if (quote) Object.assign(quote, { status: QUOTE_STATUS.DONE, approvedAt: ctx.now.toISOString() });
    await toClient(ctx, { key: "extra.approved", vars: { name: firstName(ctx.client), work }, dedupeKey: `extra:approved:${phase.id}` });
    await toExpert(ctx, { key: "extra.expert_approved", vars: { name: firstName(ctx.freelancer), work }, dedupeKey: `extra:expert-approved:${phase.id}` });
    // The payout plan's "Extra" part counts once the work is checked (project-payout-plan.js).
    if (quote?.linkId && typeof prisma?.projectPaymentLink?.findUnique === "function") {
      try {
        const row = await prisma.projectPaymentLink.findUnique({ where: { id: quote.linkId } });
        const notes = row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {};
        if (row && !notes.workCheckedAt) await prisma.projectPaymentLink.update({ where: { id: row.id }, data: { notes: { ...notes, workCheckedAt: ctx.now.toISOString() } } });
      } catch (error) {
        logger.warn?.("[AI PM] could not note the checked extra work on its payment link:", error?.message || error);
      }
    }
    logChange(ctx, { entity: "extra_work", id: quote?.id || null, action: "approved", phaseId: phase.id });
    return { extra: true };
  };

  return { enabled, tryQuote, onClientReply, reconcile, afterApproved, stateOf, hasQuotes };
};
