// Last safety check on EVERY outgoing AI PM message (all kinds, all channels). See CONTRACTS.md "C".
//
// Never sent to anyone: money (amounts, budget, margin, payout, commission), logins, passwords,
// OTPs, card / UPI / bank details. Never sent to the client or the freelancer: payment/refund talk and
// any mention of replacing the freelancer. Messages to the human PM may mention decisions (for
// example "change the freelancer?") but still never an amount, the payout or the margin.
//
// Task text is real work ("add a forgot password page", "fix the margin on the header", "set up the
// payment gateway"), so the rules look for money and secrets, not for every word a website has.
//
// checkOutgoing is pure: it returns { ok, reasons, text }. `text` is the message as it should be sent
// (for client/freelancer messages the word "freelancer" is shown as "expert", like the WhatsApp chat).

import { toPlainText } from "../whatsapp-agent/plain-words.js";

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;

const MONEY_WORDS = "budget|pay|paid|payment|price|cost|fee|fees|amount|salary|charge|charges|payout|earn|earning|earnings|rate|quote";

// "margin" is money unless it is clearly page layout ("the margin on the header", "padding and margin").
const LAYOUT_AFTER_MARGIN_RE =
  /^\s*(?:(?:on|of|in|at|around|between|under|above|below|for|near)\s+)?(?:(?:the|this|that|each|every|all|a)\s+)?(?:top|bottom|left|right|spacing|gap|between|around|padding|header|footer|menu|nav|navbar|button|buttons|section|sections|image|images|card|cards|page|pages|mobile|desktop|text|logo|layout|px|rem|em|banner|form|grid|column|columns|title|heading|sidebar|slider|hero|icon|icons|photo|photos|edge|edges|box|container)\b/i;

const marginIsMoney = (text) => {
  const re = /\bmargins?\b/gi;
  let match;
  while ((match = re.exec(text))) {
    const before = text.slice(Math.max(0, match.index - 20), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 40);
    if (/\b(?:padding|css|spacing)\s*(?:and|&|\/|,)?\s*$/i.test(before)) continue;
    if (LAYOUT_AFTER_MARGIN_RE.test(after)) continue;
    return true;
  }
  return false;
};

// Rules that apply to every role, PM included. Each rule: [reason, RegExp | (text) => boolean].
const ALWAYS_RULES = [
  // Currency amounts.
  ["currency_amount", /₹\s*\d/],
  ["currency_amount", /₹/],
  ["currency_amount", /\b(?:rs\.?|inr|usd)\s*[:.-]?\s*\d/i],
  ["currency_amount", /\$\s*\d/],
  ["currency_amount", /\d[\d,.]*\s*(?:\/-|rs\b|inr\b|usd\b|rupees?\b|rupaye\b|rupay\b|rupiya\b|bucks\b|dollars?\b)/i],
  ["currency_amount", /\d[\d,.]*\s*(?:lakhs?|lacs?|crores?|cr)\b/i],
  ["currency_amount", /\b(?:rupees?|rupaye|rupiya)\b/i],
  ["currency_amount", /(?:रुपये|रुपए|रुपया|रू\.?\s*\d)/],
  // "25k" style figures next to money words (either side, a few words apart).
  ["currency_amount", new RegExp(`\\b\\d+(?:\\.\\d+)?\\s*k\\b[^.\\n]{0,40}\\b(?:${MONEY_WORDS})\\b`, "i")],
  ["currency_amount", new RegExp(`\\b(?:${MONEY_WORDS})\\b[^.\\n]{0,40}\\b\\d+(?:\\.\\d+)?\\s*k\\b`, "i")],
  // Money words that must never appear.
  ["budget", /\bbudgets?\b/i],
  ["budget", /बजट/],
  ["margin", marginIsMoney],
  ["margin", /मार्जिन/],
  ["payout", /\bpay-?\s?outs?\b/i],
  ["payout", /\b(?:your|his|her|their|the expert'?s|the freelancer'?s)\s+earnings?\b/i],
  ["commission", /\bcommissions?\b/i],
  ["commission", /कमीशन/],
  ["money", /\b(?:paisa|paise|paisey|paiso|paison)\b/i],
  ["money", /(?:पैसे|पैसा|भुगतान)/],
  // Secrets: logins, passwords, OTPs.
  ["secret", /\bpass\s?(?:word|code)s?\s*(?:is|was|=|:|-)/i],
  ["secret", /\b(?:share|send|give|tell|here(?:'s| is)|use)\b[^.\n]{0,30}\bpass\s?(?:words?|codes?)\b/i],
  ["secret", /\bpass\s?words?\b(?!\s+(?:page|pages|field|fields|reset|screen|screens|form|box|input|option|options|link|button|strength|rules|policy|manager|flow|feature|recovery))[^.\n]{0,20}\b(?:for|of|to)\s+(?:the|your|my|our)\s+(?:account|login|hosting|admin|cpanel|wordpress|email|server|domain|site|website|instagram|facebook|google)\b/i],
  ["secret", /\b(?:pwd|passwd)\b/i],
  ["secret", /\botps?\b\s*(?:is|was|code|number|no\.?|=|:|-)?\s*\d{4,8}\b/i],
  ["secret", /\b\d{4,8}\s*(?:is\s+)?(?:your|the|my)\s+otp\b/i],
  ["secret", /\b(?:share|send|give|tell|forward)\b[^.\n]{0,20}\botps?\b/i],
  ["secret", /\bone[-\s]?time\s+(?:password|code|pin)\b/i],
  ["secret", /\b(?:verification|security|login|auth)\s+code\s*(?:is|=|:|-)?\s*\d{4,8}\b/i],
  ["secret", /\bpin\s*(?:code|number|no\.?)?\s*(?:is|=|:|-)?\s*\d{4,6}\b/i],
  ["secret", /\b(?:login|log-in|sign[-\s]?in)\s+(?:details|credentials|info|id and password)\b/i],
  // "Collect credentials and hosting access" is a normal task; only sharing actual credentials is blocked.
  ["secret", /\bcredentials?\s*(?:is|are|was|were|=|:|-)\s*\S/i],
  ["secret", /\b(?:share|send|give|tell|here(?:'s| is| are)|forward|use)\b[^.\n]{0,30}\bcredentials?\b(?!\s+(?:safely|securely|through|via|on|in)\b)/i],
  ["secret", /\b(?:api|secret|access|private)\s+(?:key|token)s?\b/i],
  ["secret", /\b(?:username|user name|user id|login id)\s*(?:is|=|:|-)/i],
  ["secret", /पासवर्ड/],
  // Card / UPI / bank details.
  ["payment_details", /\b(?:\d[ -]?){13,19}\b/],
  ["payment_details", /\bcvv\b/i],
  ["payment_details", /\b(?:card|debit card|credit card)\s+(?:number|no\.?|details)\b/i],
  ["payment_details", /\bupi\s*(?:id|handle|address|number|no\.?|pin)\b/i],
  ["payment_details", /\b(?:pay|send|transfer)\b[^.\n]{0,25}\b(?:on|to|via)\s+(?:my\s+)?(?:upi|gpay|google pay|phonepe|paytm)\b/i],
  ["payment_details", /\b[\w.-]{2,}@(?:upi|ybl|ibl|axl|apl|okaxis|okhdfcbank|okicici|oksbi|paytm|pytm|sbi|hdfcbank|icici|kotak|axisbank|yesbank|barodampay|unionbank|idfcbank|rbl|freecharge|airtel|jio|postbank|indus|federal)\b/i],
  ["payment_details", /\bifsc\b/i],
  ["payment_details", /\b[A-Z]{4}0[A-Z0-9]{6}\b/],
  ["payment_details", /\b(?:bank\s+(?:account|details)|account\s+(?:number|no\.?)|a\/c\s*(?:no\.?|number)?|acct\.?\s*(?:no\.?|number))\b/i],
];

// Extra rules for messages that reach the client or the freelancer.
const PARTY_RULES = [
  ["money", /\b(?:project|total|final|agreed|quoted|your|our|extra|additional|new|full|the project'?s)\s+(?:price|cost|fee|fees|amount|rate|charges?)\b/i],
  ["money", /\b(?:platform|service|catalance)\s+(?:fee|fees|charge|charges|cut|share)\b/i],
  [
    "money",
    /\bpayments?\b(?!\s+(?:gateway|gateways|page|pages|integration|method|methods|option|options|flow|form|button|buttons|checkout|system|module|api|section|screen|screens|provider|providers|icons?|logos?|plugin|setup|step\b))/i,
  ],
  ["money", /\brefunds?\b(?!\s+(?:policy|policies|page|pages|section|form))/i],
  ["money", /\binvoices?\b(?!\s+(?:template|templates|page|pages|design|generator|module|feature|pdf|screen))/i],
  ["money", /\b(?:salary|wage|wages|money)\b/i],
  ["money", /\b(?:pay|paid|paying)\s+(?:you|him|her|them|the expert|the freelancer|in full|back|extra|more|less|advance|upfront|for (?:this|the|your) (?:work|project|task|phase))\b/i],
  ["money", /\byour\s+(?:pay|share|cut|fee|rate|money)\b/i],
  ["money", /\b(?:advance|upfront)\s+(?:payment|amount)\b/i],
  ["replacement", /\breplac\w*\s+(?:(?:the|your|this|our|a|current)\s+)?(?:freelancer|expert|developer|designer|writer|marketer|person)\b/i],
  ["replacement", /\b(?:freelancer|expert|developer|designer)\s+(?:replacement|change|swap)\b/i],
  ["replacement", /\b(?:change|swap|switch|remove|drop|fire)\s+(?:(?:the|your|this|our|a|current)\s+)?(?:freelancer|expert|developer|designer)\b/i],
  ["replacement", /\b(?:new|another|different|other)\s+(?:freelancer|expert|developer|designer)\b/i],
  ["replacement", /\b(?:take|taking|move|moving)\s+(?:you|him|her|them)\s+off\s+(?:the|this)\s+project\b/i],
  ["replacement", /\b(?:freelancer|expert)\s+(?:badal|badlo|badlenge|change\s+kar)/i],
  ["replacement", /(?:फ्रीलांसर|एक्सपर्ट)\s*(?:को\s*)?(?:बदल|हटा)/],
];

const PM_ROLES = new Set(["PM", "CATALANCE", "ADMIN", "PROJECT_MANAGER"]);

const matches = (rule, text) => (typeof rule === "function" ? Boolean(rule(text)) : rule.test(text));

// Words from the project's own plan (SOP step and part names, written by the Catalance team): a "payment"
// there is work ("Add contact form, WhatsApp button and payments if agreed"), not money talk. Only the
// money-word rules skip them; amounts, secrets, contact and payment details are checked on the whole text.
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
const withoutTrusted = (text, trusted) => {
  if (!Array.isArray(trusted) || !trusted.length) return text;
  let value = text;
  const terms = [...new Set(trusted.map((term) => String(term || "").replace(/\s+/g, " ").trim()).filter((term) => term.length >= 4))].sort((a, b) => b.length - a.length);
  for (const term of terms.slice(0, 300)) value = value.replace(new RegExp(escapeRe(term).replace(/ /g, "\\s+"), "gi"), " ");
  return value;
};

// CONTRACT (owner WS-D): `allowMoney: true` is only for the fixed, admin-editable payment texts
// (payment link, reminder) whose amounts are computed by code. It skips the amount and payment-word
// rules and nothing else: budget, margin, payout, commission, secrets, card/UPI/bank details and
// replacing the expert stay blocked.
const MONEY_OK_REASONS = new Set(["money", "currency_amount"]);

/**
 * @param {string} text the full outgoing text (subject + body)
 * @param {{ role: "CLIENT"|"FREELANCER"|"PM", allowMoney?: boolean, trusted?: string[] }} options
 *   trusted: the project's own step and part names (never client words): the money-word rules ignore them.
 *   allowMoney: fixed admin texts that may name payments and amounts (holding replies, payment links,
 *   reminders, the handover) and a project manager's own reply: the payment-word and amount rules are
 *   skipped; secrets, contact and payment details, budget/payout words and replacement rules still apply.
 * @returns {{ ok: boolean, reasons: string[], text: string }}
 */
export const checkOutgoing = (text, { role, allowMoney = false, trusted = null } = {}) => {
  const original = typeof text === "string" ? text : String(text ?? "");
  const isPm = PM_ROLES.has(String(role || "").toUpperCase());
  const reasons = [];
  // CONTRACT (owner WS-D): allowMoney skips ONLY the "money" party rule (fixed payment texts such as
  // PAYMENT_REQUEST may say "payment"); contact-detail, secret and amount rules still apply.
  const partyRules = allowMoney ? PARTY_RULES.filter(([reason]) => reason !== "money") : PARTY_RULES;

  if (!original.trim()) reasons.push("empty");

  // Links are checked for secrets (?password=) but not for digits/currency (ids are long numbers).
  const links = original.match(URL_RE) || [];
  const withoutLinks = original.replace(URL_RE, " ");
  for (const link of links) {
    if (/[?&#](?:pass(?:word)?|pwd|otp|token|secret|key)=/i.test(link) || /\/\/[^/\s:@]+:[^/\s@]+@/.test(link)) reasons.push("secret");
  }

  const rules = isPm ? ALWAYS_RULES : [...ALWAYS_RULES, ...partyRules];
  const forMoneyWords = withoutTrusted(withoutLinks, trusted);
  for (const [reason, rule] of rules) {
    if (allowMoney === true && MONEY_OK_REASONS.has(reason)) continue;
    if (matches(rule, reason === "money" ? forMoneyWords : withoutLinks)) reasons.push(reason);
  }

  const unique = [...new Set(reasons)];
  const trimmed = original.trim();
  return { ok: unique.length === 0, reasons: unique, text: isPm ? trimmed : toPlainText(trimmed) };
};

export const __testables = { ALWAYS_RULES, PARTY_RULES, marginIsMoney, MONEY_OK_REASONS };
