// round 8 (B4): clients outside India (senior's doc 3.8). Pure: the settings are passed in, nothing is read
// here, so the bot, the admin and the tests use the same rules.
//
// Setting "international" (Admin → WhatsApp Sales Bot → International clients, sales/settings.js):
//   currencies: [{ code, symbol, rate, roundTo }]   rate = rupees for 1 unit ("1 AED = ₹22.70"); no rate = not shown
//   countries:  [{ callingCode, currency, name, words }]   which WhatsApp calling codes (and place names) use it
//   noGstExport:        No GST for clients outside India (export of services, LUT in place). Default off.
//   internationalCards: International cards are on in Razorpay. Default off. Only changes what the bot says.
//
// Who is outside India: a WhatsApp number whose calling code is not +91, or a client who clearly says their
// country or currency ("I'm in Dubai", "in AED", "USD"). What the client said wins over the number, and it
// stays for the chat (session.state.region).
//
// The client still pays in rupees (INR) through Razorpay: a price is shown in their currency first, then the
// rupee amount they pay ("AED 1,250 (₹28,000)"). With no rate for their currency: rupees only.
//
//   internationalConfig(value)                        → the setting with every field filled (defaults)
//   isForeignPhone(phone)                             → true for a number with a country code other than 91
//   callingCodeOf(phone, countries)                   → the longest configured calling code of the number, or null
//   regionFromPhone(phone, config)                    → { outside, source: "phone", callingCode, currency, country }
//   regionFromText(text, config)                      → { outside, source: "text", currency, country } | null
//   resolveRegion({ phone, stored, text, config, now }) → the region for this message (what was said wins)
//   displayCurrency(region, config)                   → the currency row to show (it has a rate), or null
//   toLocalAmount(inr, currency) / formatLocal(amount, currency) → 1250 / "AED 1,250"
//   gstDecision({ region, config })                   → { exempt, rate, reason }
//   stripGstWords(text)                               → { text, stripped }   ("+ 18% GST", "(with GST)", ...)
//   localizePriceText(text, options)                  → the text in the client's currency, without GST when exempt
//   localizeMessage(message, options)                 → the same for a WhatsApp message object (body only)
//   internationalQuestion(text, { region, config })   → { kind: "currency" | "card" | "gst", currency } | null

export const INDIA_CALLING_CODE = "91";
export const ROUNDING_STEPS = Object.freeze([1, 5, 10, 50, 100]);
export const MAX_CURRENCIES = 20;
export const MAX_COUNTRIES = 60;

const currency = (code, symbol, roundTo) => Object.freeze({ code, symbol, rate: null, roundTo });
const country = (callingCode, currencyCode, name, words) => Object.freeze({ callingCode, currency: currencyCode, name, words: Object.freeze(words) });

/** The admin's starting point: four currencies with EMPTY rates (nothing is shown until a rate is set). */
export const DEFAULT_INTERNATIONAL = Object.freeze({
  currencies: Object.freeze([currency("AED", "AED", 10), currency("USD", "$", 5), currency("GBP", "£", 5), currency("EUR", "€", 5)]),
  countries: Object.freeze([
    country("971", "AED", "United Arab Emirates", ["uae", "dubai", "abu dhabi", "sharjah", "ajman", "emirates"]),
    country("1", "USD", "USA and Canada", ["usa", "united states", "america", "new york", "california", "texas"]),
    country("44", "GBP", "United Kingdom", ["uk", "united kingdom", "england", "britain", "london", "scotland"]),
    country("49", "EUR", "Germany", ["germany", "berlin", "munich"]),
    country("33", "EUR", "France", ["france", "paris"]),
    country("39", "EUR", "Italy", ["italy", "rome", "milan"]),
    country("34", "EUR", "Spain", ["spain", "madrid", "barcelona"]),
    country("31", "EUR", "Netherlands", ["netherlands", "holland", "amsterdam"]),
    country("353", "EUR", "Ireland", ["ireland", "dublin"]),
  ]),
  noGstExport: false,
  internationalCards: false,
});

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The setting with every field present (a missing or broken part falls back to the default). */
export const internationalConfig = (value = null) => {
  const source = isObject(value) ? value : {};
  const currencies = (Array.isArray(source.currencies) ? source.currencies : DEFAULT_INTERNATIONAL.currencies)
    .filter((row) => isObject(row) && /^[A-Z]{3}$/.test(String(row.code || "")))
    .map((row) => ({
      code: String(row.code),
      symbol: String(row.symbol || row.code).trim() || String(row.code),
      rate: Number(row.rate) > 0 ? Number(row.rate) : null,
      roundTo: ROUNDING_STEPS.includes(Number(row.roundTo)) ? Number(row.roundTo) : 1,
    }));
  const countries = (Array.isArray(source.countries) ? source.countries : DEFAULT_INTERNATIONAL.countries)
    .filter((row) => isObject(row) && /^\d{1,4}$/.test(String(row.callingCode || "")) && String(row.callingCode) !== INDIA_CALLING_CODE)
    .map((row) => ({
      callingCode: String(row.callingCode),
      currency: /^[A-Z]{3}$/.test(String(row.currency || "")) ? String(row.currency) : null,
      name: String(row.name || "").trim(),
      words: (Array.isArray(row.words) ? row.words : []).map((word) => String(word || "").trim().toLowerCase()).filter((word) => word.length >= 2),
    }));
  return { currencies, countries, noGstExport: source.noGstExport === true, internationalCards: source.internationalCards === true };
};

// ---------------------------------------------------------------- who is outside India
/**
 * True for a WhatsApp number with a country code other than India's. WhatsApp sends every number with its
 * code; an Indian mobile saved without +91 (10 digits starting 6 to 9) is Indian, and a number too short
 * to be real is left as India (nothing changes for it).
 */
export const isForeignPhone = (phone) => {
  const value = digits(phone).replace(/^00/, "");
  if (value.length < 8) return false;
  if (value.length >= 11) return !value.startsWith(INDIA_CALLING_CODE);
  return !(value.length === 10 && /^[6-9]/.test(value));
};

/** The longest configured calling code the number starts with ("971501234567" → "971"), or null. */
export const callingCodeOf = (phone, countries = []) => {
  const value = digits(phone).replace(/^00/, "");
  if (!isForeignPhone(value)) return null;
  const codes = (Array.isArray(countries) ? countries : []).map((row) => String(row?.callingCode || "")).filter(Boolean);
  return codes.filter((code) => value.startsWith(code)).sort((a, b) => b.length - a.length)[0] || null;
};

/** The region of a WhatsApp number: India, or outside India with its configured currency (if any). */
export const regionFromPhone = (phone, config = internationalConfig()) => {
  if (!isForeignPhone(phone)) return { outside: false, source: "phone", callingCode: INDIA_CALLING_CODE, currency: null, country: "India" };
  const code = callingCodeOf(phone, config.countries);
  const row = code ? config.countries.find((entry) => entry.callingCode === code) : null;
  return { outside: true, source: "phone", callingCode: code, currency: row?.currency || null, country: row?.name || null };
};

// Currency words: the code of any configured currency, plus these names.
const CURRENCY_NAMES = Object.freeze([
  ["AED", /\b(?:dirhams?|dhs)\b|दिरहम/iu],
  ["USD", /\b(?:us\s*dollars?|dollars?)\b|डॉलर/iu],
  ["GBP", /\b(?:pounds?\s+sterling|british\s+pounds?|sterling)\b|पाउंड/iu],
  ["EUR", /\beuros?\b|यूरो/iu],
]);
// "I live abroad", "outside India", "NRI", "videsh": outside India, currency unknown.
const ABROAD_RE = /\b(?:outside\s+(?:of\s+)?india|not\s+in\s+india|abroad|overseas|\bnri\b|videsh(?:\s+mein)?)\b|विदेश/iu;
// Where the client is: "in Dubai", "from UAE", "based in London", "Dubai based", "Dubai mein", "Dubai se".
const CUE_BEFORE = "(?:in|from|at|based\\s+in|located\\s+in|living\\s+in|live\\s+in|stay(?:ing)?\\s+in|out\\s+of)";
const CUE_AFTER = "(?:based|mein|me|main|se|say|में|से)";
const placeRe = (word) =>
  new RegExp(`(?:^|[^\\p{L}])(?:${CUE_BEFORE}\\s+(?:the\\s+)?${escapeRe(word)}|${escapeRe(word)}\\s+${CUE_AFTER})(?![\\p{L}])|^\\s*${escapeRe(word)}(?:\\s*,\\s*[\\p{L} ]{2,30})?[\\s.!]*$`, "iu");
const INDIA_RE = new RegExp(`(?:^|[^\\p{L}])(?:${CUE_BEFORE}\\s+india|india\\s+${CUE_AFTER}|i\\s*(?:am|'m)\\s+indian)(?![\\p{L}])|भारत\\s+(?:में|से)`, "iu");

/** The currency the text names (a configured code, or a currency name), or null. */
const currencyInText = (text, config) => {
  for (const row of config.currencies) {
    if (new RegExp(`(?:^|[^\\p{L}])${escapeRe(row.code)}(?![\\p{L}])`, "iu").test(text)) return row.code;
  }
  for (const [code, re] of CURRENCY_NAMES) if (re.test(text)) return code;
  if (/\$\s?\d/.test(text)) return "USD";
  return null;
};

/**
 * What the message says about where the client is: outside India (with the currency named, else the
 * place's currency), India ("I'm in India"), or null when it says nothing clear.
 */
export const regionFromText = (text, config = internationalConfig()) => {
  const value = String(text ?? "").trim();
  if (!value || value.length > 1200) return null;
  const named = currencyInText(value, config);
  const place = config.countries.find((row) => row.words.some((word) => placeRe(word).test(value))) || null;
  if (named || place) {
    return { outside: true, source: "text", currency: named || place?.currency || null, country: place?.name || null };
  }
  if (INDIA_RE.test(value)) return { outside: false, source: "text", currency: null, country: "India" };
  if (ABROAD_RE.test(value)) return { outside: true, source: "text", currency: null, country: null };
  return null;
};

/**
 * The client's region for this message. What they said (now, or earlier in the chat: `stored`) wins over
 * the number; a currency the text did not name comes from the number when both are outside India.
 */
export const resolveRegion = ({ phone = "", stored = null, text = "", config = internationalConfig(), now = Date.now() } = {}) => {
  const said = regionFromText(text, config);
  const kept = said ? { ...said, at: new Date(now).toISOString() } : isObject(stored) && stored.source === "text" ? stored : null;
  const fromPhone = regionFromPhone(phone, config);
  if (!kept) return fromPhone;
  if (kept.outside && !kept.currency && fromPhone.outside && fromPhone.currency) {
    return { ...kept, currency: fromPhone.currency, country: kept.country || fromPhone.country };
  }
  return kept;
};

// ---------------------------------------------------------------- money in their currency
/** The currency row to show the client (outside India, with a rate set), or null (rupees only). */
export const displayCurrency = (region, config = internationalConfig()) => {
  if (!region?.outside || !region.currency) return null;
  const row = config.currencies.find((entry) => entry.code === region.currency);
  return row && Number(row.rate) > 0 ? row : null;
};

/** Rupees → the currency, rounded to the row's step (never 0 for a real amount). */
export const toLocalAmount = (inr, row) => {
  const rate = Number(row?.rate);
  const amount = Number(inr);
  if (!(rate > 0) || !(amount > 0)) return 0;
  const raw = amount / rate;
  const step = ROUNDING_STEPS.includes(Number(row.roundTo)) ? Number(row.roundTo) : 1;
  const rounded = Math.round(raw / step) * step;
  return rounded > 0 ? rounded : Math.max(1, Math.round(raw));
};

/** "AED 1,250", "$1,250", "£1,250": a letter symbol gets a space, a sign does not. */
export const formatLocal = (amount, row) => {
  const symbol = String(row?.symbol || row?.code || "").trim();
  const number = Math.round(Number(amount) || 0).toLocaleString("en-US");
  return /^\p{L}{2,}$/u.test(symbol) ? `${symbol} ${number}` : `${symbol}${number}`;
};

/** "1 AED = ₹22.70" style rate words: "₹22.7". */
export const formatRate = (row) => {
  const rate = Number(row?.rate);
  if (!(rate > 0)) return "";
  return `₹${rate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
};

/** GST for this client: none only when the admin's switch is on and the client is outside India. */
export const gstDecision = ({ region = null, config = internationalConfig() } = {}) => {
  const exempt = Boolean(config.noGstExport && region?.outside);
  return { exempt, rate: exempt ? 0 : 0.18, reason: exempt ? "export" : null };
};

// ---------------------------------------------------------------- texts
// The GST words of the bot's texts (English, Hinglish, Hindi). Removed for a client who pays no GST.
const GST_PATTERNS = Object.freeze([
  /,\s*(?:each|har ek|हर एक)\s*\+\s*\d{1,2}(?:\.\d+)?\s*%\s*GST(?=\s*:)/giu,
  /\s*\+\s*\d{1,2}(?:\.\d+)?\s*%\s*GST\b/giu,
  /\s*\+\s*GST\b/giu,
  /\s*\((?:with|incl\.?|including|plus)\s+(?:\d{1,2}%\s*)?GST\)/giu,
  /\s*\(GST\s+(?:ke\s+saath|sahit|के साथ|सहित)\)/giu,
  /\s+incl\.?\s+\d{1,2}%\s*GST\b/giu,
  /\s+with\s+GST\b/giu,
  /\s*\bPlus GST\.?/giu,
  /,?\s*GST included\b/giu,
]);

/** The text without its GST words → { text, stripped }. */
export const stripGstWords = (text) => {
  let value = String(text ?? "");
  let stripped = false;
  for (const pattern of GST_PATTERNS) {
    const next = value.replace(pattern, "");
    if (next !== value) stripped = true;
    value = next;
  }
  if (stripped) value = value.replace(/[ \t]+([.,:;!?।])/g, "$1").replace(/[ \t]{2,}/g, " ");
  return { text: value, stripped };
};

// "₹28,000", "₹1,20,000", "₹ 5000", "₹1.5 lakh" (never one already shown next to their currency: "(₹28,000)").
const INR_RE = /(?<![(\d])₹\s?(\d[\d,]*(?:\.\d+)?)(\s?(?:lakh|lac)\b)?/giu;

const defaultAmount = ({ local, inr }) => `${local} (${inr})`;

/**
 * A text for this client: without GST words when they pay no GST (with the note once), and each rupee
 * amount shown in their currency first (when a rate is set). Options:
 *   currency   the displayCurrency row, or null
 *   noGst      true when the client pays no GST
 *   amount     ({ local, inr }) → the words for one amount (Bot Control "intl.amount")
 *   noGstNote  the note added when GST words were removed ("No GST: export of services.")
 *   maxLength  the longest text allowed; a change that does not fit is left out (GST words still go)
 * → { text, converted, stripped }
 */
export const localizePriceText = (text, { currency = null, noGst = false, amount = defaultAmount, noGstNote = "", maxLength = Infinity } = {}) => {
  let value = String(text ?? "");
  let stripped = false;
  if (noGst) {
    const result = stripGstWords(value);
    value = result.text;
    stripped = result.stripped;
    const note = String(noGstNote || "").trim();
    if (stripped && note && !/\bno\s+gst\b|export of services|बिना GST|GST nahi|GST नहीं/iu.test(value) && value.length + note.length + 2 <= maxLength) value = `${value.trimEnd()}\n\n${note}`;
  }
  let converted = 0;
  if (currency && Number(currency.rate) > 0) {
    const next = value.replace(INR_RE, (match, number, lakh) => {
      const rupees = Number(String(number).replace(/,/g, "")) * (lakh ? 100000 : 1);
      if (!(rupees > 0)) return match;
      converted += 1;
      return amount({ local: formatLocal(toLocalAmount(rupees, currency), currency), inr: match.trim() });
    });
    if (next.length <= maxLength) value = next;
    else converted = 0;
  }
  return { text: value, converted, stripped };
};

const BODY_LIMITS = Object.freeze({ text: 4096, interactive: 1024 });

/** The body text of a WhatsApp message object and a setter for it, or null (templates, media). */
const bodyOf = (message) => {
  if (!isObject(message)) return null;
  if (message.type === "text" && isObject(message.text) && typeof message.text.body === "string") {
    return { text: message.text.body, max: BODY_LIMITS.text, set: (body) => ({ ...message, text: { ...message.text, body } }) };
  }
  const interactive = message.type === "interactive" && isObject(message.interactive) ? message.interactive : null;
  if (interactive && isObject(interactive.body) && typeof interactive.body.text === "string") {
    return {
      text: interactive.body.text,
      max: BODY_LIMITS.interactive,
      set: (body) => ({ ...message, interactive: { ...interactive, body: { ...interactive.body, text: body } } }),
    };
  }
  return null;
};

/** True for the payment link message (a link button to Razorpay). */
export const isPayLinkMessage = (message) => {
  const interactive = isObject(message?.interactive) ? message.interactive : null;
  const url = String(interactive?.action?.parameters?.url || "");
  return interactive?.type === "cta_url" && /(?:^https:\/\/)(?:[a-z0-9-]+\.)*(?:rzp\.io|razorpay\.com)\//i.test(url);
};

/**
 * A WhatsApp message for this client (body only; buttons keep their rupee words). Same options as
 * localizePriceText plus:
 *   payNote    a line added to the payment link message when amounts were shown in their currency
 *   rateNote   a line added to the first message with their currency (the caller says when: firstNote)
 * → { message, converted, stripped, noted }
 */
export const localizeMessage = (message, { currency = null, noGst = false, amount = defaultAmount, noGstNote = "", payNote = "", rateNote = "", firstNote = false } = {}) => {
  const body = bodyOf(message);
  if (!body || (!currency && !noGst)) return { message, converted: 0, stripped: false, noted: false };
  const result = localizePriceText(body.text, { currency, noGst, amount, noGstNote, maxLength: body.max });
  let text = result.text;
  let noted = false;
  if (result.converted) {
    const extra = isPayLinkMessage(message) ? String(payNote || "").trim() : firstNote ? String(rateNote || "").trim() : "";
    if (extra && text.length + extra.length + 2 <= body.max) {
      text = `${text.trimEnd()}\n\n${extra}`;
      noted = true;
    }
  }
  if (text === body.text) return { message, converted: 0, stripped: false, noted: false };
  return { message: body.set(text), converted: result.converted, stripped: result.stripped, noted };
};

// ---------------------------------------------------------------- questions the bot answers from the setting
const ASKING_RE = /\?|\b(?:can|could|may|do|does|is|are|will|possible|accept|allowed|kya|sakte|sakta|sakti|hoga|chalega)\b|क्या|सकते|चलेगा/iu;
const PAY_WORD_RE = /\b(?:pay|paying|payment|payments|price|prices|pricing|charge|charged|cost|quote|invoice|bill|accept|transfer|send money|rate)\b|bhugtan|payment|keemat|kimat|भुगतान|कीमत|पेमेंट/iu;
const CARD_RE = /\b(?:cards?|visa|master\s?card|amex|american express|credit\s+card|debit\s+card)\b|कार्ड/iu;
const FOREIGN_CARD_RE = /\b(?:international|foreign|overseas|abroad|non[\s-]?indian|outside\s+india|uae|uk)\s+(?:credit\s+|debit\s+)?cards?\b|\bcards?\s+(?:from|of)\s+(?:abroad|outside\s+india|another\s+country|uae|dubai|usa|uk)\b|विदेशी\s+कार्ड|international\s+card/iu;
const GST_RE = /\bgst\b|जीएसटी/iu;

/**
 * A question this setting answers: paying in another currency, paying by an international card, or GST
 * (only for a client who pays no GST). → { kind, currency } | null. Long messages are left to the flow.
 */
export const internationalQuestion = (text, { region = null, config = internationalConfig(), exempt = false } = {}) => {
  const value = String(text ?? "").trim();
  if (!value || value.length > 300 || !ASKING_RE.test(value)) return null;
  if (FOREIGN_CARD_RE.test(value) || (region?.outside && CARD_RE.test(value) && PAY_WORD_RE.test(value))) return { kind: "card", currency: null };
  const named = currencyInText(value, config);
  if (named && named !== "INR" && (PAY_WORD_RE.test(value) || value.split(/\s+/).length <= 6)) return { kind: "currency", currency: named };
  if (exempt && GST_RE.test(value)) return { kind: "gst", currency: null };
  return null;
};
