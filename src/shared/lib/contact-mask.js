// Hides contact details that a client or an expert types in the project chat, so the work and the
// payments stay on Catalance (27 Dec fix plan: "Phone numbers, emails and payment links shared in the
// project chat are hidden"). Pure and shared: the backend uses it on every read and live send, the
// frontend only to match its own just-sent (optimistic) message with the hidden copy the server echoes.
//
//   maskContactDetails(text) → { text, masked, kinds }   kinds ⊂ phone | email | upi | contact_link |
//                                                          payment_link | bank | handle
//   hasContactDetails(text)  → boolean
//   isSameSentText(sent, received) → true when `received` is `sent` as typed or with details hidden
//
// Hidden: phone numbers (Indian mobiles and landlines with or without +91 / 0 / 091, spaces, dashes,
// dots, brackets; international numbers with + or 00; 1800 numbers), emails (also "name [at] gmail
// [dot] com"), UPI ids (name@okaxis, 98xxxxxxxx@ybl), WhatsApp / Telegram / Messenger / Signal / Skype /
// Discord links, outside payment links (upi://, razorpay.me, paytm, PhonePe, GPay, PayPal, Instamojo,
// PayU, Cashfree, Stripe, ...), bank account numbers (next to "a/c", "account no") and IFSC codes, and
// Telegram / Skype / Signal / Discord handles.
// Kept: catalance.in / catalance.com links and emails, rzp.io links (the payment links Catalance's own
// server creates through Razorpay), every other link (work links, Figma, Drive, the client's own
// website or Instagram), prices (₹20,000, Rs 1,50,000), dates, times, counts ("5 to 10 photos"), order /
// invoice / transaction ids, pin codes and file attachments (only the text is ever looked at).

export const CONTACT_MASK = "[hidden]";
export const CONTACT_HIDDEN_NOTICE = "For your safety, contact details are hidden. Keep chatting here on Catalance.";
export const CONTACT_HIDDEN_STAFF_MARK = "Hidden from client and expert";

// Links that are never hidden (host or any sub-domain of it).
const OWN_HOSTS = ["catalance.in", "catalance.com", "rzp.io"];

// Direct-contact links: chatting on these takes the client and the expert off Catalance.
const CONTACT_HOSTS = [
  "wa.me",
  "wa.link",
  "whatsapp.com",
  "whatsapp.net",
  "t.me",
  "telegram.me",
  "telegram.dog",
  "telegram.org",
  "m.me",
  "ig.me",
  "signal.me",
  "signal.group",
  "line.me",
  "discord.gg",
  "join.skype.com",
  "u.wechat.com",
  "viber.click",
  "invite.viber.com",
];

// Payment links that are not Catalance's own (Catalance's are rzp.io, made by the server).
const PAYMENT_HOSTS = [
  "razorpay.me",
  "pages.razorpay.com",
  "rzp.page",
  "paytm.me",
  "paytm.link",
  "phon.pe",
  "phonepe.me",
  "gpay.app.goo.gl",
  "pay.google.com",
  "paypal.me",
  "paypal.com",
  "instamojo.com",
  "imjo.in",
  "pmny.in",
  "payu.in",
  "payumoney.com",
  "cfre.in",
  "payments.cashfree.com",
  "buy.stripe.com",
  "checkout.stripe.com",
  "donate.stripe.com",
  "wise.com",
  "venmo.com",
  "cash.app",
  "buymeacoffee.com",
  "ko-fi.com",
  "payoneer.com",
  "easebuzz.in",
  "bharatpe.com",
];

// URL schemes that open a call, a chat or a payment app.
const CONTACT_SCHEMES = new Set(["mailto", "tel", "sms", "whatsapp", "tg", "skype", "viber", "callto", "facetime", "signal"]);
const PAYMENT_SCHEMES = new Set(["upi", "paytmmp", "phonepe", "tez", "gpay", "paypal"]);

// UPI handles (the part after @ in a UPI id). Emails always have a dot after the @, UPI ids do not.
const UPI_HANDLES = [
  "upi", "ybl", "ibl", "axl", "apl", "yapl", "rapl", "okaxis", "okhdfcbank", "okicici", "oksbi", "okbizaxis",
  "paytm", "pytm", "ptyes", "ptaxis", "pthdfc", "ptsbi", "sbi", "hdfcbank", "hdfcbankjd", "icici", "kotak",
  "axisbank", "axisb", "yesbank", "yesbankltd", "barodampay", "unionbank", "unionbankofindia", "idfcbank",
  "idfcfirst", "rbl", "freecharge", "airtel", "airtelpaymentsbank", "jio", "postbank", "indus", "federal",
  "fbl", "kbl", "kvb", "aubank", "pnb", "boi", "cnrb", "ubi", "centralbank", "mahb", "iob", "indianbank",
  "dbs", "hsbc", "sc", "citi", "citigold", "abfspay", "waicici", "wahdfcbank", "waaxis", "wasbi", "ikwik",
  "mbk", "naviaxis", "superyes", "jupiteraxis", "fifederal", "niyoicici", "pingpay", "payzapp", "idbi",
  "allbank", "andb", "uco", "psb", "tjsb", "cub", "csbpay", "dlb", "equitas", "esaf", "jkb", "lvb", "kaypay",
  "timecosmos", "slice", "bpunity", "oneyes", "tapicici", "yescred", "goaxb", "dhani", "amazonpay",
];

// The first 4 letters of common bank IFSC codes (an IFSC is 4 letters, 0, then 6 letters or digits).
const IFSC_BANKS = [
  "SBIN", "HDFC", "ICIC", "UTIB", "KKBK", "PUNB", "BARB", "CNRB", "UBIN", "YESB", "IDIB", "IOBA", "BKID",
  "MAHB", "CBIN", "INDB", "FDRL", "IDFB", "AUBL", "RATN", "KARB", "SIBL", "UCBA", "PSIB", "JAKA", "DLXB",
  "TMBL", "KVBL", "CIUB", "CSBK", "DBSS", "HSBC", "SCBL", "CITI", "DEUT", "ESFB", "UJVN", "FINO", "PYTM",
  "AIRP", "NSPB", "JIOP", "IPOS", "IBKL", "ORBC", "ALLA", "ANDB", "CORP", "VIJB", "SYNB", "BKDN", "UTBI",
];

// http(s)/www links, scheme links (mailto:, tel:, upi://, ...) and bare "domain.tld/path" links.
const LINK_RE = new RegExp(
  [
    String.raw`\b(?:https?|ftp):\/\/[^\s<>"'\]]+`,
    String.raw`\bwww\.[^\s<>"'\]]+`,
    String.raw`\b(?:${[...CONTACT_SCHEMES, ...PAYMENT_SCHEMES].join("|")}):(?:\/\/)?[^\s<>"'\]]+`,
    String.raw`\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\/[^\s<>"'\]]*`,
  ].join("|"),
  "gi"
);
const TRAILING_PUNCTUATION_RE = /[.,;:!?)'"]+$/;

const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/g;
const MAIL_DOMAINS = "gmail|googlemail|yahoo|ymail|rediffmail|rediff|outlook|hotmail|live|msn|icloud|proton|protonmail|zoho|aol";
// "name [at] gmail [dot] com", "name(at)site(dot)in", "name at gmail dot com", "name @ gmail . com".
const SPELLED_EMAIL_RES = [
  /\b[A-Za-z0-9._%+-]+\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*[A-Za-z0-9-]+(?:\s*(?:\.|\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*[A-Za-z]{2,})+\b/gi,
  new RegExp(String.raw`\b[A-Za-z0-9._%+-]+\s*(?:@|\s+at\s+)\s*(?:${MAIL_DOMAINS})\s*(?:\.|\s+dot\s+)\s*(?:com|in|co\.in|co|net|org)\b`, "gi"),
];

const UPI_RE = new RegExp(String.raw`(?<![A-Za-z0-9._-])[A-Za-z0-9._-]{2,}@(?:${UPI_HANDLES.join("|")})(?![A-Za-z0-9@-]|\.[A-Za-z0-9])`, "gi");
// Any "something@handle" written right after "UPI" (UPI id / UPI address / UPI: ...).
const UPI_CUE_RE = /\bupi\b(?:\s*(?:id|address|handle|no\.?|number))?\s*(?:is|:|-|=)?\s*([A-Za-z0-9._-]{2,}@[A-Za-z]{2,})(?![A-Za-z0-9@-]|\.[A-Za-z0-9])/gi;
// A phone number used as a UPI id with any handle: 9876543210@anything.
const PHONE_UPI_RE = /(?<![A-Za-z0-9._-])(?:\+?91)?[6-9]\d{9}@[A-Za-z]{2,}(?![A-Za-z0-9@-]|\.[A-Za-z0-9])/g;

const ACCOUNT_RE = /\b(?:a\/c|a\/c\.|acc|acct|account|bank\s+account|khata)\.?\s*(?:no\.?|number|num|#)?\s*(?:is|:|-|=)?\s*(\d(?:[\s-]?\d){8,17})(?!\d)/gi;
const IFSC_CUE_RE = /\bifsc\b/i;
const IFSC_ANY_RE = /\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b/g;
const IFSC_KNOWN_RE = new RegExp(String.raw`\b(?:${IFSC_BANKS.join("|")})0[A-Z0-9]{6}\b`, "g");

const HANDLE_RE = /\b(?:telegram|tg|skype|signal|discord|snapchat|kik|wechat|threema)\b[^\n@]{0,24}?(@[A-Za-z0-9_.]{3,32})/gi;
const SKYPE_ID_RE = /\b(live:[A-Za-z0-9._-]{3,})/gi;

// Phone candidates. Each is checked by isPhone before it is hidden.
const PHONE_RES = [
  // +91 98765 43210, +1 (415) 555-2671, +44 20 7946 0958, (+91) 98765-43210
  ["plus", /(?<![\p{L}\p{N}_])\(?\+\s?\(?\d(?:[\s().-]{0,2}\d){7,14}(?!\d)/gu],
  // 0091 98765 43210, 00971 50 123 4567
  ["intl00", /(?<![\p{L}\p{N}_])00[1-9](?:[\s().-]{0,2}\d){7,13}(?!\d)/gu],
  // 98765 43210, 098765-43210, 91 98765 43210, 9 8 7 6 5 4 3 2 1 0
  ["mobile", /(?<![\p{L}\p{N}_])(?:(?:0{0,2}91|0)[\s.-]{0,2})?\(?[6-9](?:[\s().-]{0,2}\d){9}(?!\d)/gu],
  // 1800 123 4567, 1860-500-1234
  ["tollfree", /(?<![\p{L}\p{N}_])1[89]00[\s.-]{0,2}\d{3}[\s.-]{0,2}\d{3,4}(?!\d)/gu],
  // 011-23456789, 0120 1234567, (022) 2345 6789
  ["landline", /(?<![\p{L}\p{N}_])\(?0[1-9]\d{1,3}\)?[\s.-]{0,2}\d{2,4}(?:[\s.-]{0,2}\d{2,4}){1,2}(?!\d)/gu],
];

// Numbers right after these words are ids, not phone numbers ("Order id 9876543210", "UTR: 7...").
const ID_CUE_RE =
  /\b(?:order|invoice|inv|bill|ref|reference|txn|transaction|utr|rrn|ticket|booking|receipt|tracking|awb|consignment|sku|gstin|gst|serial|pnr|aadhaar|aadhar|pan)\s*(?:id|no\.?|number|num|code|#)?\s*[:#.=-]?\s*$/i;
// Weaker words count only with "id" / "no" / "number" after them ("payment id 98...", not "pay 98...").
const WEAK_ID_CUE_RE =
  /\b(?:payment|request|case|complaint|lead|project|task|batch|lot|model|part|product|item|application|registration|reg|roll|enrolment|enrollment|policy|customer|client|user|member|employee|student)\s*(?:id|no\.?|number|num|code|#)\s*[:#.=-]?\s*$/i;
const CURRENCY_BEFORE_RE = /(?:₹|\brs\.?|\binr|\busd|\$|€|£|\brupees?)\s*$/i;

const digitsOf = (value) => String(value).replace(/\D/g, "");

const isCountingList = (raw) => {
  const groups = raw.split(/\D+/).filter(Boolean).map(Number);
  if (groups.length < 4) return false;
  return groups.every((value, index) => index === 0 || value === groups[index - 1] + 1);
};

const isPhone = (kind, raw, before, after = "") => {
  const digits = digitsOf(raw);
  if (ID_CUE_RE.test(before) || WEAK_ID_CUE_RE.test(before) || CURRENCY_BEFORE_RE.test(before)) return false;
  // "#9876543210", "INV-9876543210", "v2.9876543210", "12/9876543210": part of an id, a path or a number.
  // ("Mob.9876543210" and "No.9876543210" are still phone numbers.)
  if (/(?:[#@/\\]|\p{N}[-.,:]|\p{L}-)$/u.test(before)) return false;
  // The number goes on after the match ("6.30-7.30-8.30-9.30", "9876543210.5"): not a phone number.
  if (/^[.,:/-]\d/.test(after)) return false;
  if (isCountingList(raw)) return false;
  switch (kind) {
    case "plus":
      return digits.length >= 8 && digits.length <= 15;
    case "intl00":
      return digits.length >= 10 && digits.length <= 15;
    case "mobile": {
      const local = digits.replace(/^(?:0091|091|91|0)(?=[6-9]\d{9}$)/, "");
      return local.length === 10 && /^[6-9]/.test(local);
    }
    case "tollfree":
      return digits.length === 10 || digits.length === 11;
    case "landline":
      return digits.length === 11 && /^0[1-9]/.test(digits);
    default:
      return false;
  }
};

const hostMatches = (host, list) => list.some((entry) => host === entry || host.endsWith(`.${entry}`));

/** "https://Wa.Me/91..." → { scheme: "https", host: "wa.me", path: "/91..." } (scheme "" for bare links). */
const parseLink = (link) => {
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(link);
  let scheme = "";
  let rest = link;
  if (schemeMatch && !/^www\./i.test(link) && (/^[a-z][a-z0-9+.-]*:\/\//i.test(link) || CONTACT_SCHEMES.has(schemeMatch[1].toLowerCase()) || PAYMENT_SCHEMES.has(schemeMatch[1].toLowerCase()))) {
    scheme = schemeMatch[1].toLowerCase();
    rest = link.slice(schemeMatch[0].length).replace(/^\/\//, "");
  }
  const hostPart = rest.split(/[/?#]/)[0] || "";
  const host = hostPart.replace(/^[^@]*@/, "").replace(/:\d+$/, "").toLowerCase().replace(/^www\./, "");
  return { scheme, host, path: rest.slice(hostPart.length) };
};

/** → null (keep the link) or the kind of detail it is. */
const classifyLink = (link) => {
  const { scheme, host, path } = parseLink(link);
  if (scheme === "mailto") {
    const domain = String(link.split("@")[1] || "").split(/[?#]/)[0].toLowerCase();
    return hostMatches(domain, OWN_HOSTS) ? null : "email";
  }
  if (CONTACT_SCHEMES.has(scheme)) return "contact_link";
  if (PAYMENT_SCHEMES.has(scheme)) return "payment_link";
  if (!host) return null;
  if (hostMatches(host, OWN_HOSTS)) return null;
  if (hostMatches(host, CONTACT_HOSTS)) return "contact_link";
  if ((host === "discord.com" || host === "discordapp.com") && /^\/invite\b/i.test(path)) return "contact_link";
  if (hostMatches(host, PAYMENT_HOSTS)) return "payment_link";
  // A link that carries a UPI payment ("...?pa=name@okaxis") or a WhatsApp chat ("...send?phone=").
  if (/[?&]pa=[^&\s]*@/i.test(path) || /\/send\/?\?phone=/i.test(path)) return "payment_link";
  return null;
};

const PROTECT_OPEN = "\uE000";
const PROTECT_CLOSE = "\uE001";
// Index → letters so a protected link never looks like digits to the phone rules.
const indexToken = (index) => `${PROTECT_OPEN}${String(index).replace(/\d/g, (d) => String.fromCharCode(97 + Number(d)))}${PROTECT_CLOSE}`;
const PROTECTED_RE = new RegExp(`${PROTECT_OPEN}([a-j]+)${PROTECT_CLOSE}`, "g");

const EMPTY_RESULT = (text) => ({ text, masked: false, kinds: [] });

// Cheap first look: a text with none of these cannot hold a detail, so the full rules are skipped
// (chat history is checked on every poll). Every rule below needs at least one of them.
const MAYBE_DETAIL_RE = new RegExp(
  [
    "@",
    String.raw`:\/\/`,
    String.raw`\bwww\.`,
    String.raw`[a-z0-9-]\.[a-z]{2,}\/`,
    String.raw`\d(?:[\s().-]{0,2}\d){7}`,
    String.raw`[a-z]{4}0[a-z0-9]{6}`,
    String.raw`\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}`,
    String.raw`\b(?:${MAIL_DOMAINS})\b`,
    String.raw`\b(?:ifsc|skype|${[...CONTACT_SCHEMES, ...PAYMENT_SCHEMES].join("|")}):?`,
  ].join("|"),
  "i"
);

/**
 * Hides contact details in one chat text.
 * @param {string} text
 * @param {{ mask?: string }} [options]
 * @returns {{ text: string, masked: boolean, kinds: string[] }}
 */
export const maskContactDetails = (text, { mask = CONTACT_MASK } = {}) => {
  if (typeof text !== "string" || !text.trim() || !MAYBE_DETAIL_RE.test(text)) return EMPTY_RESULT(text);
  const kinds = new Set();
  const kept = [];
  let out = text;

  const hide = (kind) => {
    kinds.add(kind);
    return mask;
  };

  // 1. Links: hide contact and outside payment links, protect every other link from the rules below.
  out = out.replace(LINK_RE, (match) => {
    const trailing = (TRAILING_PUNCTUATION_RE.exec(match) || [""])[0];
    const link = trailing ? match.slice(0, -trailing.length) : match;
    const kind = classifyLink(link);
    if (kind) return hide(kind) + trailing;
    kept.push(link);
    return indexToken(kept.length - 1) + trailing;
  });

  // 2. UPI ids before emails ("name@okaxis" has no dot; "9876543210@ybl" must not become a phone).
  out = out.replace(UPI_CUE_RE, (match, id) => match.replace(id, hide("upi")));
  out = out.replace(UPI_RE, () => hide("upi"));
  out = out.replace(PHONE_UPI_RE, () => hide("upi"));

  // 3. Emails (Catalance's own addresses stay).
  out = out.replace(EMAIL_RE, (match) => {
    const domain = match.split("@")[1].toLowerCase();
    return hostMatches(domain, OWN_HOSTS) ? match : hide("email");
  });
  for (const re of SPELLED_EMAIL_RES) out = out.replace(re, () => hide("email"));

  // 4. Bank details.
  out = out.replace(ACCOUNT_RE, (match, number) => match.replace(number, hide("bank")));
  out = out.replace(IFSC_CUE_RE.test(out) ? IFSC_ANY_RE : IFSC_KNOWN_RE, () => hide("bank"));

  // 5. Chat app handles ("telegram @arjun_dev", "skype live:arjun").
  out = out.replace(HANDLE_RE, (match, handle) => match.replace(handle, hide("handle")));
  if (/\bskype\b/i.test(out)) out = out.replace(SKYPE_ID_RE, () => hide("handle"));

  // 6. Phone numbers.
  for (const [kind, re] of PHONE_RES) {
    out = out.replace(re, (match, offset, whole) => {
      const before = whole.slice(Math.max(0, offset - 24), offset);
      const after = whole.slice(offset + match.length, offset + match.length + 3);
      return isPhone(kind, match, before, after) ? hide("phone") : match;
    });
  }

  if (!kinds.size) return EMPTY_RESULT(text);
  out = out.replace(PROTECTED_RE, (_match, letters) => kept[Number(letters.replace(/[a-j]/g, (c) => String(c.charCodeAt(0) - 97)))] ?? "");
  return { text: out, masked: true, kinds: [...kinds] };
};

export const hasContactDetails = (text) => maskContactDetails(text).masked;

/** True when `received` is `sent` exactly or `sent` with its contact details hidden (optimistic echo). */
export const isSameSentText = (sent, received) => {
  const left = String(sent ?? "").trim();
  const right = String(received ?? "").trim();
  if (left === right) return true;
  if (!right.includes(CONTACT_MASK)) return false;
  return String(maskContactDetails(left).text ?? "").trim() === right;
};

// Exported for tests.
export const __internals = { classifyLink, parseLink, isPhone };
