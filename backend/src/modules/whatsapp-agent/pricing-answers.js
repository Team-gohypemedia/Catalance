// Prices for the question bot (agent.js), read from the Sales Bot price table (sales/pricing.js;
// Admin → Sales Bot → Prices). Pure functions: the table is passed in, so tests and the admin
// preview use the same code as live chats.
//
//   isPriceQuestion("Cafe website, kitna kharcha aayega?")           → true
//   priceFor(table, { serviceId: "website_uiux", text })              → { row, scenario, range, time, gstRate }
//   priceLine(price, { t, lang })  → "*Business website*: ₹10,000 to ₹25,000 + 18% GST, 2 to 3 weeks."
//   recommendBudget(table, { serviceId, text })                       → { amount, row } | null
//   priceFacts(table, { serviceId })  → the table as plain lines for the AI's prompt
//
// Every ₹ amount comes from a table row; nothing here invents a price.

import { ALL_SERVICES, DEFAULT_PRICE_ROWS, GST_RATE } from "./sales/constants.js";
import { formatRange, pickRow, rowPrices, rowsFor, toPriceService } from "./sales/pricing.js";

/** The default table (what the Sales Bot uses until an admin changes it). */
export const DEFAULT_PRICE_TABLE = Object.freeze({ gstRate: GST_RATE, rows: DEFAULT_PRICE_ROWS });

// "How much", "kitna lagega", "kharcha", "price", "खर्च"... but not "how much time" / "kitne din".
// Words that ask about money. Words that only state an amount ("₹20,000", "rupees", "budget") are
// left out: "my budget is 20k" is an answer, not a price question.
const PRICE_WORD_RE =
  /\b(price|prices|pricing|priced|cost|costs|costing|charge|charges|charging|fee|fees|quote|quotation|rates?|kharcha|kharch|kharche|kharchaa|daam|keemat|kimat|kitne ka|kitne me|kitne mein|kitne main)\b|कीमत|खर्च|दाम|रेट|कितने का|कितने में/i;
const HOW_MUCH_RE = /\b(how much|kitna|kitni|kitne)\b|कितना|कितनी|कितने/i;
const TIME_WORD_RE = /\b(time|days?|din|weeks?|hafte|hafta|months?|mahine|mahina|samay|waqt|long|jaldi|deadline)\b|समय|दिन|हफ्ते|महीने/i;
const COUNT_WORD_RE = /\b(pages?|products?|posts?|reels?|videos?|people|log|experts?)\b/i;
const ASKING_RE = /\?|\b(how much|what|kya|kitna|kitne|kitni|batao|bataiye|bataye|bata do|tell|share|send|approx|around|lagbhag)\b|कितना|क्या|बताओ|बताइए/i;

/** True when the message asks what something costs (any language the bot speaks). */
export const isPriceQuestion = (text) => {
  const value = String(text || "").trim();
  if (!value || value.length > 400) return false;
  const words = value.split(/\s+/).length;
  if (PRICE_WORD_RE.test(value)) return ASKING_RE.test(value) || words <= 4; // "logo price"
  // "kitna lagega?" / "kitne paise lagenge" ask the price; "kitna time lagega?" / "how many pages" do not.
  return HOW_MUCH_RE.test(value) && !TIME_WORD_RE.test(value) && !COUNT_WORD_RE.test(value) && /\?|lag|hoga|padega|banega|lagta|paise|paisa|rupay/i.test(value);
};

/**
 * The client's message without its price question, for the project description:
 * "Cafe website, kitna kharcha aayega?" → "Cafe website"; "How much is a logo?" → "".
 */
export const withoutPriceQuestion = (text) =>
  String(text || "")
    .split(/(?<=[,?.!\n।])\s*/)
    .filter((part) => part.trim() && !isPriceQuestion(part))
    .join(" ")
    .replace(/[\s,;:–-]+$/, "")
    .trim();

// "How long will it take?", "kitne din lagenge?", "कितने दिन लगेंगे?"
const TIME_ASK_RE = /\b(how long|how many (days|weeks|months)|how soon|kitne din|kitne dino|kitna time|kitna samay|kitne time|kab tak)\b|कितने दिन|कितना समय|कब तक/i;

/** True when the message asks how long the work takes (and not what it costs). */
export const isTimeQuestion = (text) => {
  const value = String(text || "").trim();
  if (!value || value.length > 300 || isPriceQuestion(value)) return false;
  return TIME_ASK_RE.test(value) && /\?|lag|hoga|hogi|banega|ban ja|take|deliver|ready|लग|होगा|बनेगा/i.test(value);
};

const WEBSITE_KEYS = new Set(["website", "store", "fix"]);

/** Website service id (website_uiux) → the Sales Bot's service key ("website"); null when it has none. */
export const salesKeyFor = (serviceId) => {
  const id = String(serviceId || "").trim();
  if (!id) return null;
  const match = ALL_SERVICES.find((service) => service.platformKey === id) || ALL_SERVICES.find((service) => service.key === id);
  return match?.key || null;
};

/** "Business website, 5 to 8 pages" → "Business website" (a comma inside brackets stays). */
export const shortScenario = (scenario) => {
  const text = String(scenario || "").trim();
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) return text.slice(0, i).trim();
  }
  return text;
};

const lowerFirst = (text) => {
  const value = String(text || "").trim();
  return /^[A-Z][a-z]/.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value;
};

const gstOf = (table) => (table && !Array.isArray(table) && Number.isFinite(table.gstRate) ? table.gstRate : GST_RATE);

const tableRowsOf = (table) => (Array.isArray(table) ? table : Array.isArray(table?.rows) ? table.rows : []);
/** A table linked to Admin → Services (price-links.js linkPriceTable): each row knows its service's slug. */
const isLinked = (table) => Boolean(table && !Array.isArray(table) && table.linked);
/** The rows a linked table has for the service with this slug (Admin → Services id/slug). */
const linkedRowsFor = (table, serviceId) => {
  const slug = String(serviceId || "").trim();
  return slug ? tableRowsOf(table).filter((row) => row && row.serviceSlug === slug) : [];
};

/**
 * One row of a service's own rows, by what the client said: the Sales Bot's matching rules for the
 * rows' price group (website / store / fix words, Android + iPhone, local or full SEO...), else the
 * service's first row (its default).
 */
const pickAmong = (table, rows, text) => {
  const sub = { gstRate: gstOf(table), rows };
  const inside = (row) => (row && rows.includes(row) ? row : null);
  const groups = [...new Set(rows.map((row) => String(row.service || "")))];
  if (groups.some((group) => WEBSITE_KEYS.has(toKey(group)))) {
    const guessed = inside(pickRow(sub, { service: null, text }));
    if (guessed && WEBSITE_KEYS.has(toKey(guessed.service))) return guessed;
    const site = inside(pickRow(sub, { service: "website", text }));
    if (site) return site;
  }
  const counts = new Map();
  for (const row of rows) counts.set(row.service, (counts.get(row.service) || 0) + 1);
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return (main && inside(pickRow(sub, { service: toKey(main), text }))) || rows[0];
};

/**
 * The price-table row for a service and what the client said; null when the table has no row for it.
 * A linked table (Admin → Services): only the rows linked to that service. Otherwise the old codes.
 */
export const rowFor = (table, { serviceId = null, text = "" } = {}) => {
  if (serviceId && isLinked(table)) {
    const own = linkedRowsFor(table, serviceId);
    return own.length ? pickAmong(table, own, text) : null;
  }
  const salesKey = salesKeyFor(serviceId);
  if (serviceId && !salesKey) return null; // a website service the price table does not know
  if (!salesKey) return pickRow(table, { service: null, text }); // no service yet: from the words
  if (!WEBSITE_KEYS.has(salesKey)) return rowsFor(table, salesKey).length ? pickRow(table, { service: salesKey, text }) : null;
  // Website work: the words decide between a site, an online store and a fix.
  const guessed = pickRow(table, { service: null, text });
  if (guessed && WEBSITE_KEYS.has(toKey(guessed.service))) return guessed;
  return pickRow(table, { service: "website", text });
};

// Price service ("website", "store", "fix", "branding"...) → Sales Bot key.
const toKey = (priceService) => ALL_SERVICES.find((service) => service.priceService === priceService)?.key || priceService;

/** { row, scenario, range: { low, high, openEnded, unit }, time, gstRate } or null. */
export const priceFor = (table, { serviceId = null, text = "" } = {}) => {
  const row = rowFor(table, { serviceId, text });
  if (!row) return null;
  const low = Math.max(0, Math.round(Number(row.low) || 0));
  const high = Math.max(low, Math.round(Number(row.high) || 0));
  return {
    row,
    scenario: shortScenario(row.scenario),
    range: { low, high, openEnded: Boolean(row.openEnded), unit: row.unit || "one_time" },
    time: lowerFirst(row.time || ""),
    gstRate: gstOf(table),
  };
};

/** One line for the client: "*Business website*: ₹10,000 to ₹25,000 + 18% GST, 2 to 3 weeks." */
export const priceLine = (price, { t, lang = "en" } = {}) => {
  if (!price) return "";
  const vars = {
    scenario: price.scenario,
    range: formatRange(price.range, lang),
    gst: Math.round(price.gstRate * 100),
    time: price.time,
  };
  return price.time ? t("price.range", vars) : t("price.range_no_time", vars);
};

/** "*Business website*: usually 2 to 3 weeks." ("" when the row has no time). */
export const timeLine = (price, { t } = {}) => (price?.time ? t("price.time", { scenario: price.scenario, time: price.time }) : "");

/**
 * The budget the bot recommends when the client never named one: the row's "Recommended" option
 * (the same number the Sales Bot offers). Monthly work is a monthly amount.
 */
export const recommendBudget = (table, { serviceId = null, text = "" } = {}) => {
  const price = priceFor(table, { serviceId, text });
  if (!price) return null;
  const { recommended } = rowPrices(price.row);
  return recommended > 0 ? { amount: recommended, monthly: price.range.unit === "month", price } : null;
};

/**
 * The price table as plain lines for the AI ("quote only these"). With a service: its rows first,
 * then the rest; the whole table is small (about 20 rows).
 */
export const priceFacts = (table, { serviceId = null } = {}) => {
  const rows = Array.isArray(table) ? table : Array.isArray(table?.rows) ? table.rows : DEFAULT_PRICE_ROWS;
  if (!rows.length) return "";
  const gst = Math.round(gstOf(table) * 100);
  const salesKey = salesKeyFor(serviceId);
  const own = salesKey ? new Set(WEBSITE_KEYS.has(salesKey) ? ["website", "store", "fix"] : [toPriceService(salesKey)]) : new Set();
  const isOwn = serviceId && isLinked(table) ? (row) => row.serviceSlug === String(serviceId).trim() : (row) => own.has(row.service);
  const ordered = [...rows.filter(isOwn), ...rows.filter((row) => !isOwn(row))];
  const lines = ordered.map((row) => {
    const range = { low: row.low, high: Math.max(row.low, row.high), openEnded: Boolean(row.openEnded), unit: row.unit || "one_time" };
    return `- ${row.scenario}: ${formatRange(range, "en")}${row.time ? `, ${lowerFirst(row.time)}` : ""}`;
  });
  return [
    `Catalance price table (every price + ${gst}% GST). When the client asks what it costs, give the matching range from this table, with "+ ${gst}% GST" and the time. Never give any other number, never a discount, and say the final price depends on the work. Do not bring up money yourself.`,
    ...lines,
  ].join("\n");
};
