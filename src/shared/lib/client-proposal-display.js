// Client-facing proposal display helpers.
// The proposal generator still writes internal fields (framework, database, hosting, SOP ...);
// clients only see plain-language deliverables and prices "+ 18% GST".

export const GST_RATE_PERCENT = 18;
export const GST_SUFFIX = `+ ${GST_RATE_PERCENT}% GST`;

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

/**
 * Appends "+ 18% GST" to a client-facing price. Leaves text without an amount
 * (or that already mentions GST) unchanged.
 */
export const formatClientPriceWithGst = (value = "") => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/\bgst\b/i.test(text)) return text;
  if (!hasMoneyAmount(text) && !/^\d[\d,]*(?:\.\d+)?$/.test(text)) return text;
  return `${text} ${GST_SUFFIX}`;
};

/**
 * Converts a parsed proposal ({ fields, sections }) into the client-facing view:
 * hides tech sections, de-jargons text and adds GST to the budget.
 */
export const buildClientProposalView = (parsed = {}) => {
  const fields = { ...(parsed?.fields || {}) };
  if (fields.budget) {
    fields.budget = formatClientPriceWithGst(fields.budget);
  }

  const sections = (Array.isArray(parsed?.sections) ? parsed.sections : [])
    .filter((section) => !isHiddenClientProposalSection(section?.title))
    .map((section) => {
      const isPriceSection = /\b(?:budget|price|pricing|cost|investment|fee)\b/i.test(String(section?.title || ""));
      const lines = (Array.isArray(section?.lines) ? section.lines : [])
        .filter((line) => !isPurelyTechnicalItem(line))
        .map((line) => toClientFriendlyProposalText(line))
        .map((line) => (isPriceSection ? formatClientPriceWithGst(line) : line))
        .filter(Boolean);
      const list = toClientFriendlyProposalList(section?.list).map((item) =>
        isPriceSection ? formatClientPriceWithGst(item) : item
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
