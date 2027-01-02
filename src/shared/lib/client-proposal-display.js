// Client-facing proposal display helpers.
// The proposal generator still writes internal fields (framework, database, hosting, SOP ...);
// clients only see plain-language deliverables and prices "+ 18% GST".
// Round 4 (B2, doc 2.5): ad spend (the client's own Meta / Google budget) never gets GST: it shows
// "(paid by you to Meta/Google, no GST)" instead, and a mixed budget line only adds GST to the fee part.

export const GST_RATE_PERCENT = 18;
export const GST_SUFFIX = `+ ${GST_RATE_PERCENT}% GST`;
// round 8 (B4): a client outside India with "No GST for clients outside India" on (export of services).
export const NO_GST_SUFFIX = "(no GST: export of services)";
const NO_GST_TEXT_REGEX = /\b(?:no|without|zero)\s+gst\b|export of services/i;

// Section / field titles that are internal-only and never shown to clients.
const HIDDEN_CLIENT_SECTION_REGEX =
  /\b(?:frontend|front[\s-]end|backend|back[\s-]end|framework|database|hosting|tech(?:nology)?\s*stack|technolog(?:y|ies)|tools?\s*(?:&|and)?\s*stack|website build type|build type|sop|standard operating|api|apis|infrastructure|devops|server|deployment)\b/i;

export const isHiddenClientProposalSection = (title = "") =>
  HIDDEN_CLIENT_SECTION_REGEX.test(String(title || ""));

// Technology names: list items that are only about these are dropped for clients.
const TECH_NAME_SOURCE = [
  "react(?:\\.js|js)?",
  "next(?:\\.js|js)",
  "vue(?:\\.js|js)?",
  "nuxt(?:\\.js)?",
  "angular",
  "svelte",
  "node(?:\\.js|js)?",
  "express\\.js",
  "expressjs",
  "nestjs",
  "django",
  "flask",
  "fastapi",
  "laravel",
  "php",
  "ruby on rails",
  "spring boot",
  "\\.net",
  "mongodb",
  "mongo",
  "postgres(?:ql)?",
  "mysql",
  "sqlite",
  "redis",
  "firebase",
  "supabase",
  "prisma",
  "graphql",
  "rest(?:ful)? api",
  "aws",
  "amazon web services",
  "gcp",
  "google cloud",
  "azure",
  "vercel",
  "netlify",
  "heroku",
  "digitalocean",
  "docker",
  "kubernetes",
  "tailwind(?:\\s*css)?",
  "typescript",
  "javascript",
  "flutter",
  "react native",
  "kotlin",
  "ci\\/cd",
].join("|");

const TECH_NAME_REGEX = new RegExp(`\\b(?:${TECH_NAME_SOURCE})(?![a-z])`, "i");
const TECH_NAME_GLOBAL_REGEX = new RegExp(
  `\\s*(?:,\\s*|\\s+(?:and|&|with|using|on|in|via)\\s+)?\\b(?:${TECH_NAME_SOURCE})(?![a-z])`,
  "gi"
);

// Jargon -> plain language.
const JARGON_REPLACEMENTS = [
  [/\bSOPs?\b/g, "work plan"],
  [/\bstandard operating procedures?\b/gi, "work plan"],
  [/\bthird[-\s]party APIs?\b/gi, "third-party connections"],
  [/\bAPI integrations?\b/gi, "connections to other tools"],
  [/\bAPIs?\b/g, "connections"],
  [/\bback[-\s]?end\b/gi, "behind-the-scenes system"],
  [/\bfront[-\s]?end\b/gi, "website"],
  [/\bdatabase\b/gi, "secure data storage"],
  [/\bhosting\b/gi, "going live"],
  [/\bframeworks?\b/gi, "setup"],
  [/\btech(?:nology)?\s*stack\b/gi, "setup"],
  [/\bCMS\b/g, "easy content editor"],
  [/\bCI\/CD\b/gi, "updates"],
];

const isPurelyTechnicalItem = (text = "") => {
  const value = String(text || "").trim();
  if (!value) return false;
  if (!TECH_NAME_REGEX.test(value)) return false;
  // If removing tech names leaves almost nothing meaningful, the item is purely technical.
  const stripped = value
    .replace(TECH_NAME_GLOBAL_REGEX, " ")
    .replace(/\b(?:built|build|using|with|on|in|and|&|for|the|a|an|stack|framework|setup|based|powered|by|frontend|backend|database|hosting|api|apis)\b/gi, " ")
    .replace(/[^a-z]+/gi, " ")
    .trim();
  return stripped.split(/\s+/).filter(Boolean).length < 2;
};

/** Plain-language version of one proposal line for clients. */
export const toClientFriendlyProposalText = (text = "") => {
  let value = String(text || "");
  if (!value.trim()) return "";
  value = value.replace(TECH_NAME_GLOBAL_REGEX, "");
  for (const [pattern, replacement] of JARGON_REPLACEMENTS) {
    value = value.replace(pattern, replacement);
  }
  return value
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/\b(using|with|on|via|in)\s*([.,;]|$)/gi, "$2")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, "")
    .trim();
};

/** Client-friendly list: drops purely technical items and de-jargons the rest. */
export const toClientFriendlyProposalList = (items = []) =>
  Array.from(
    new Set(
      (Array.isArray(items) ? items : [])
        .filter((item) => !isPurelyTechnicalItem(item))
        .map((item) => toClientFriendlyProposalText(item))
        .filter(Boolean)
    )
  );

const hasMoneyAmount = (value = "") =>
  /(?:₹|rs\.?|inr|\$|usd)\s*\d|\d[\d,]*(?:\.\d+)?\s*(?:k|l|lakh|lakhs|lac|cr|crore)?\s*(?:₹|rs\.?|inr|\/-)|\d{1,3}(?:,\d{2,3})+/i.test(
    String(value || "")
  );

export const AD_SPEND_NOTE = "(paid by you to Meta/Google, no GST)";

// "Ad spend", "ads budget", "advertising budget", "Meta ads budget", "Google spend", "paid directly to Meta" ...
const AD_SPEND_REGEX =
  /\b(?:ads?|advert(?:ising|isement)?|media|campaign|boost(?:ing)?)\s*(?:spend|spends|budget|budgets)\b|\b(?:meta|google|facebook|instagram|fb|youtube|linkedin)(?:\s+ads?)?\s+(?:spend|budget)\b|\bpaid\s+(?:directly\s+)?(?:by\s+you\s+)?to\s+(?:meta|google|facebook|instagram)\b/i;
// The fee itself, or a fee that only names ad spend to leave it out ("management fee, excluding ad spend").
const AD_SPEND_FEE_REGEX = /\b(?:fee|fees|management|retainer|service\s+charges?|our\s+charges?|excl\w*|not\s+includ\w*|without)\b/i;

/** True for a line about the client's own ad spend (no GST on it), not our fee. */
export const isAdSpendText = (value = "") => {
  const text = String(value ?? "");
  return AD_SPEND_REGEX.test(text) && !AD_SPEND_FEE_REGEX.test(text);
};

// Where a budget line splits into parts: ";", "|", "•", new lines, ", " before a word, " + " before a word or ₹.
const PRICE_PART_SEPARATOR = /(\s*[;|•\n]\s*|,\s+(?=[A-Za-z])|\s+\+\s+(?=[A-Za-z₹]))/;

const hasPriceAmount = (text) => hasMoneyAmount(text) || /^\d[\d,]*(?:\.\d+)?$/.test(String(text ?? "").trim());

const formatPricePart = (part, adSpend, noteAdSpend = true, noGst = false) => {
  const text = String(part ?? "").trim();
  if (!text) return part;
  if (/\bgst\b/i.test(text)) return text;
  const hasAmount = hasPriceAmount(text);
  const isAdSpend = isAdSpendText(text) || (adSpend && hasAmount && !AD_SPEND_FEE_REGEX.test(text));
  if (isAdSpend) return noteAdSpend ? `${text} ${AD_SPEND_NOTE}` : text;
  if (!hasAmount) return text;
  return `${text} ${noGst ? NO_GST_SUFFIX : GST_SUFFIX}`; // round 8 (B4): noGst
};

/** An "Ad budget" / "Meta ad spend" title (not "Budget & ad spend", which also holds our fee). */
export const isAdSpendSectionTitle = (title = "") => {
  const text = String(title ?? "");
  if (!isAdSpendText(text)) return false;
  const rest = text.replace(new RegExp(AD_SPEND_REGEX.source, "gi"), " ");
  return !/\b(?:budget|price|pricing|cost|costs|investment|fee|fees)\b/i.test(rest);
};

/**
 * Appends "+ 18% GST" to a client-facing price. Leaves text without an amount
 * (or that already mentions GST) unchanged. Ad spend gets AD_SPEND_NOTE instead (round 4);
 * `{ adSpend: true }` treats the whole text as ad spend (an "Ad budget" section).
 * round 8 (B4): `{ noGst: true }` (a client outside India, export of services) says "(no GST: export of
 * services)" instead of "+ 18% GST".
 */
export const formatClientPriceWithGst = (value = "", { adSpend = false, noGst = false } = {}) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (NO_GST_TEXT_REGEX.test(text)) return text;
  if (adSpend || !AD_SPEND_REGEX.test(text)) return formatPricePart(text, adSpend, true, noGst);
  const pieces = text.split(PRICE_PART_SEPARATOR);
  if (pieces.length === 1) return formatPricePart(text, false, true, noGst);
  // One note per line: on the ad-spend parts with an amount, else on the first ad-spend part.
  const parts = pieces.filter((_, index) => index % 2 === 0);
  const adParts = parts.filter((piece) => isAdSpendText(piece) && !/\bgst\b/i.test(piece));
  const noted = new Set(adParts.some(hasPriceAmount) ? adParts.filter(hasPriceAmount) : adParts.slice(0, 1));
  return pieces
    .map((piece, index) => (index % 2 === 1 ? piece : formatPricePart(piece, false, noted.has(piece), noGst)))
    .join("");
};

/**
 * Converts a parsed proposal ({ fields, sections }) into the client-facing view:
 * hides tech sections, de-jargons text and adds GST to the budget.
 * round 8 (B4): `{ noGst: true }` (or a price section that says "No GST: export of services", as the
 * WhatsApp bot writes it for a client outside India) shows no GST on the prices.
 */
export const buildClientProposalView = (parsed = {}, { noGst = false } = {}) => {
  const fields = { ...(parsed?.fields || {}) };
  const sectionSaysNoGst = (section) =>
    [...(Array.isArray(section?.lines) ? section.lines : []), ...(Array.isArray(section?.list) ? section.list : [])].some((line) => NO_GST_TEXT_REGEX.test(String(line ?? "")));
  const allNoGst = noGst || (Array.isArray(parsed?.sections) ? parsed.sections : []).some((section) => /\b(?:budget|price|pricing|cost|investment|fee)\b/i.test(String(section?.title || "")) && sectionSaysNoGst(section));
  if (fields.budget) {
    fields.budget = formatClientPriceWithGst(fields.budget, { noGst: allNoGst });
  }

  const sections = (Array.isArray(parsed?.sections) ? parsed.sections : [])
    .filter((section) => !isHiddenClientProposalSection(section?.title))
    .map((section) => {
      const isPriceSection = /\b(?:budget|price|pricing|cost|investment|fee)\b/i.test(String(section?.title || ""));
      // An "Ad budget" / "Ad spend" section is all the client's own ad money: no GST on any line.
      const priceOptions = { adSpend: isAdSpendSectionTitle(section?.title), noGst: allNoGst }; // round 8 (B4): noGst
      const lines = (Array.isArray(section?.lines) ? section.lines : [])
        .filter((line) => !isPurelyTechnicalItem(line))
        .map((line) => toClientFriendlyProposalText(line))
        .map((line) => (isPriceSection ? formatClientPriceWithGst(line, priceOptions) : line))
        .filter(Boolean);
      const list = toClientFriendlyProposalList(section?.list).map((item) =>
        isPriceSection ? formatClientPriceWithGst(item, priceOptions) : item
      );
      return { ...section, lines, list };
    })
    .filter((section) => section.lines.length > 0 || section.list.length > 0);

  return {
    ...parsed,
    fields,
    sections,
  };
};
