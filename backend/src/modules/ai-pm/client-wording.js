// WS-B2: plain client wording for SOP steps (used by sop-library.js, composer.js and client-inputs.js).
//
//   isVerbFirst(text)                 "Collect credentials…", "Agree on pages", "Set up hosting" → true
//   isCollectionTitle(title)          round 5: the step IS getting something from the client (see below)
//   defaultNeedsClientInput(title)    true for steps that are about getting things from the client
//   defaultClientProvides(title)      round 5: such a step is the client's alone (no expert work)
//   clientLabelFromTitle(title)       "Collect credentials, hosting access…" → "Access details, hosting access…"
//   clientAskFromTitle(title)         the same, as the words after "Please share …"
//   CLIENT_INPUT_SEED                 hand-written labels and asks for the built-in SOP steps
//   clientInputSeedFor(templateKey, stepId)
//
// Nothing here talks about money, prices or passwords: every seed text passes the outgoing guard
// (checked in the tests).

// Verbs SOP step titles start with. As the subject of a client sentence such a title reads badly, so it
// becomes `the work for "…"` (composer.withThe) unless the step has a client label.
const VERBS = [
  "add", "agree", "align", "analy[sz]e", "apply", "approve", "arrange", "audit", "brainstorm", "build", "check", "choose",
  "clean", "collect", "compile", "complete", "conduct", "configure", "confirm", "connect", "coordinate", "create", "decide",
  "define", "deliver", "deploy", "design", "develop", "document", "draft", "edit", "enable", "ensure", "establish", "export",
  "finali[sz]e", "find", "fix", "format", "gather", "generate", "get", "hand\\s+over", "identify", "implement", "improve",
  "install", "integrate", "launch", "list", "lock", "make", "map", "match", "migrate", "monitor", "obtain", "onboard",
  "optimi[sz]e", "organi[sz]e", "outline", "perform", "plan", "post", "prepare", "present", "produce", "provide", "publish",
  "receive", "record", "refine", "render", "replace", "request", "research", "review", "revise", "run", "schedule", "select",
  "send", "set\\s*up", "setup", "share", "shoot", "shortlist", "sketch", "start", "submit", "test", "track", "train", "update",
  "upload", "verify", "write",
];
const VERB_FIRST_RE = new RegExp(`^(?:${VERBS.join("|")})\\b`, "i");

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export const isVerbFirst = (text) => VERB_FIRST_RE.test(clean(text));

// Steps that are about getting things from the client: "Collect …", "Request …", "Gather …", "Obtain …",
// but never an approval or feedback step ("Obtain final approval…").
const INPUT_VERB_RE = /^(?:collect|request|gather|obtain)\b/i;
const NOT_INPUT_RE = /\b(?:approv\w*|feedback|sign[-\s]?off|review)\b/i;
// Round 5 (P4): "Get …" / "Receive …" only count when the title says it comes from the client ("Get the logo,
// brand colours and photos from the client"); "Receive the UGC videos" (from creators) is work, not an input.
const GET_VERB_RE = /^(?:get|receive|source)\b/i;
const FROM_CLIENT_RE = /\b(?:from|by)\s+(?:the\s+)?(?:client|customer)s?\b|\b(?:client|customer)['’]s\b/i;
const ASK_CLIENT_RE = /^ask\s+(?:the\s+)?(?:client|customer)\s+(?:for|to\s+(?:send|share|provide|give))\b/i;

/**
 * Round 5 (P4): true when the step IS getting something from the client (a "collection" step: logo, photos,
 * brand colours, page text, access): "Collect / Request / Gather / Obtain …", "Get / Receive … from the
 * client", "Ask the client for …". Never an approval, feedback or review step. Such a step goes only to the
 * client and is done when the client sends it (client-inputs.js); the expert never gets it as a task.
 */
export const isCollectionTitle = (title) => {
  const text = clean(title);
  if (!text || NOT_INPUT_RE.test(text)) return false;
  if (INPUT_VERB_RE.test(text) || ASK_CLIENT_RE.test(text)) return true;
  return GET_VERB_RE.test(text) && FROM_CLIENT_RE.test(text);
};

/** True when an SOP step title asks for files, access or details from the client. */
export const defaultNeedsClientInput = (title) => isCollectionTitle(title);

/**
 * Round 5 (P4): the default of "the client provides it (no expert work)" for a step that needs the client:
 * true for a collection title. A step an admin ticked "Needs the client" whose title is the expert's work
 * ("Design the homepage") is a work step that needs an input: it goes back to the expert once it arrives.
 */
export const defaultClientProvides = (title) => isCollectionTitle(title);

// Words the outgoing guard stops in a client message ("share … credentials", "API keys").
const SAFE_WORDS = [
  [/\bapi\s+(?:keys?|tokens?)\b/gi, "API access"],
  [/\b(?:secret|access|private)\s+(?:keys?|tokens?)\b/gi, "access details"],
  [/\bcredentials?\b/gi, "access details"],
  [/\b(?:login|log-in|sign[-\s]?in)\s+(?:details|credentials|info)\b/gi, "access details"],
  [/\bpasswords?\b/gi, "access details"],
  [/\bbudgets?\b/gi, "plan"],
];
const safeWords = (text) => SAFE_WORDS.reduce((value, [pattern, words]) => value.replace(pattern, words), text);

const LEADING_VERB_RE = /^(?:(?:ask\s+(?:the\s+)?(?:client|customer)\s+(?:for|to\s+(?:send|share|provide|give)))|collect|request|gather|obtain|get|receive|source|share|provide)\s+(?:the\s+|all\s+)?(?:required\s+|needed\s+)?/i;
// "… from the client" / "… from the customer" at the end of a title (round 5): the client reads the thing only.
const FROM_CLIENT_TAIL_RE = /\s+(?:from|by)\s+(?:the\s+)?(?:client|customer)s?\s*[.!]?\s*$/i;
const CLIENTS_HEAD_RE = /^(?:the\s+)?(?:client|customer)['’]s\s+/i;

/** "Collect credentials, hosting access, and brand guidelines" → "Access details, hosting access, and brand guidelines". */
export const clientLabelFromTitle = (title) => {
  const text = clean(safeWords(clean(title).replace(LEADING_VERB_RE, "").replace(CLIENTS_HEAD_RE, "").replace(FROM_CLIENT_TAIL_RE, ""))).replace(/[.;:!]+$/, "");
  if (!text) return "";
  const label = text.length > 80 ? `${text.slice(0, 77).replace(/\s+\S*$/, "")}…` : text;
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/** The words after "Please share …": "the access details, hosting access, and brand guidelines". */
export const clientAskFromTitle = (title) => {
  const label = clientLabelFromTitle(title);
  if (!label) return "";
  const lowered = /^[A-Z][a-z]/.test(label) && !/^[A-Z][a-z]+[A-Z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
  return /^(?:the|your|a|an|any|some)\s/i.test(lowered) ? lowered : `the ${lowered}`;
};

// Hand-written words for the built-in SOP steps that need something from the client (template key →
// step id → { label, ask }). The label names the thing in client messages; the ask follows "Please share".
// Only the built-in seed uses these: an SOP an admin saved keeps its own words.
// prettier-ignore
export const CLIENT_INPUT_SEED = Object.freeze({
  WEBSITE: {
    w1: { label: "Website access and brand details", ask: "access to your hosting and domain, and your brand colours and fonts" },
    w3: { label: "Logo, photos and page text", ask: "your logo, 5 to 10 photos and the text for each page" },
  },
  APP: { a1: { label: "App store accounts and design files", ask: "access to your Google Play and App Store developer accounts, and any design files you have" } },
  SOFTWARE: { s1: { label: "Server access and business details", ask: "access to your server and a short note on how your business works" } },
  SEO: { seo1: { label: "Website, Google Business and analytics access", ask: "access to your website, your Google Business Profile and Google Analytics" } },
  PERFORMANCE_MARKETING: { pm1: { label: "Ad account access and brand files", ask: "access to your ad accounts and pixel, and your logo and brand files" } },
  LEAD_GENERATION: { lg1: { label: "CRM and ad account access", ask: "access to your CRM and ad accounts, and a short note on the leads you want" } },
  SOCIAL_MEDIA_MANAGEMENT: { sm1: { label: "Social page access and brand files", ask: "access to your social media pages, your logo and brand colours, and a few past posts" } },
  CREATIVE_DESIGN: { cd1: { label: "Brand guide, references and text", ask: "your brand guide or logo, a few designs you like and the text to use" } },
  BRANDING_KIT: { bk1: { label: "Business details and current logo", ask: "a short note on your business and customers, and your current logo if you have one" } },
  VIDEO_SERVICE: { vs1: { label: "Raw videos, script and brand files", ask: "your raw videos, the script and your logo or brand files" } },
  AI_VIDEO_GENERATION: { av1: { label: "Script, voice choice and brand files", ask: "the script, the kind of voice you want and your logo or brand files" } },
  CGI_3D_VFX: { cgi1: { label: "Product files and references", ask: "your product files or 3D models, a few references and any storyboard you have" } },
  WRITING_CONTENT: { wc1: { label: "Topics and brand details", ask: "the topics you want, your brand details and the tone you like" } },
  CUSTOMER_SUPPORT: { cs1: { label: "Helpdesk access and FAQs", ask: "access to your helpdesk, your FAQs and any reply templates you use" } },
  INFLUENCER_MARKETING: { im1: { label: "Brand guide, product samples and goals", ask: "your brand guide, product samples and the goals for this campaign" } },
  UGC_MARKETING: { ugc1: { label: "Product details and shipping address", ask: "your product details, where to send the samples and what you need in the videos" } },
  CRM_ERP: { erp1: { label: "Server access and data exports", ask: "access to your server, a short note on how your team works today and your data exports" } },
  AI_AUTOMATION: { ai1: { label: "Tool access and workflow details", ask: "access to the tools we will connect (like Zapier or Make) and a short note on how the work flows today" } },
  WHATSAPP_CHATBOT: { wc1: { label: "Meta Business access and chat scripts", ask: "access to your Meta Business account and the chat scripts you want" } },
  AI_VOICE_AGENT: { va1: { label: "Phone system access and call scripts", ask: "access to your phone system, the call scripts and your FAQs" } },
});

/** { label, ask } for a built-in step, or null. */
export const clientInputSeedFor = (templateKey, stepId) => CLIENT_INPUT_SEED[templateKey]?.[String(stepId)] || null;

export const DEFAULT_INPUT_DUE_DAYS = 2;
