// Part B (AI brain): checks every bot reply before it is sent.
//
//   const checker = createReplyChecker({ llm, settings, logger });
//   await checker.checkText(text, ctx)       → { ok, problems: [precise strings], by: "rules" | "judge" }
//   await checker.checkMessage(message, ctx) → same, for a built WhatsApp message (body + buttons/rows + Meta limits)
//   await checker.guard({ generate, fallback, ctx }) → { text, by: "ai" | "fallback", problems }
//
// ctx = { lead, stage, language, kind, allowedPrices?, brief?, leadText?, source?: "ai"|"fixed", judge?: false }
// Rules always run (no LLM). AI-written text (ctx.source "ai", guard's generate(), or any text that is
// not a fixed answers.js template) also goes to the AI judge when `judge` is on. Fixed texts are
// pre-approved: rules run, problems are logged, ok stays true (Meta limits still block).

import { DEFAULT_PRICE_ROWS, GST_RATE, SETTING_KEYS } from "./constants.js";
import { allTemplates, factLines, getAnswer } from "./answers.js";
import { WEBSITE_PAYMENT_PLAN, describePaymentPlan } from "../../projects/service-payment-plan.js";
import { devanagariShare, hinglishScore, normalizeLanguage } from "./language.js";
import { asciiDigits, askJsonWithin, readSetting, withTimeout } from "./validate.js";
import { installments, tablePrices } from "./pricing.js";

export const MAX_AI_CHARS = 350;
export const DEFAULT_PRICE_TABLE = Object.freeze({ gstRate: GST_RATE, rows: DEFAULT_PRICE_ROWS });
const META = Object.freeze({ buttons: 3, buttonTitle: 20, rows: 10, rowTitle: 24, rowDescription: 72, interactiveBody: 1024, textBody: 4096, header: 60, footer: 60, listButton: 20, ctaText: 20 });

export const priceTableOf = (value) => (value && Array.isArray(value.rows) && value.rows.length ? value : Array.isArray(value) && value.length ? { gstRate: GST_RATE, rows: value } : DEFAULT_PRICE_TABLE);

const inr = (n) => `₹${Math.round(Number(n)).toLocaleString("en-IN")}`;

// ---------------------------------------------------------------- ₹ amounts

const MONEY_RE =
  /(?:₹|\brs\.?|\binr\b)\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(k\b|lakhs?\b|lacs?\b|l\b|crores?\b|cr\b|लाख|करोड़))?|(\d[\d,]*(?:\.\d+)?)\s*(lakhs?\b|lacs?\b|लाख)?\s*(?:rupees|rupaye|रुपये|रुपए)/giu;
const unitMultiplier = (unit = "") => {
  const u = String(unit || "").toLowerCase();
  if (!u) return 1;
  if (u === "k") return 1000;
  if (/^(?:lakhs?|lacs?|l|लाख)$/.test(u)) return 100000;
  if (/^(?:crores?|cr|करोड़)$/.test(u)) return 10000000;
  return 1;
};

/** Every rupee amount in a text: "₹12,000", "₹1 lakh+", "₹1,00,000", "Rs. 5000/-", "₹10k", "₹1.5 लाख", "12000 rupees". */
export const parseMoney = (text) => {
  const source = asciiDigits(String(text ?? ""));
  const out = [];
  for (const m of source.matchAll(MONEY_RE)) {
    const digits = (m[1] ?? m[3] ?? "").replace(/,/g, "");
    const value = Number(digits) * unitMultiplier(m[2] ?? m[4]);
    if (Number.isFinite(value) && value > 0) out.push({ raw: m[0].trim(), value: Math.round(value) });
  }
  return out;
};

const numbersOfOptions = (options) => {
  if (!options || typeof options !== "object") return [];
  const out = [];
  const take = (n) => Number.isFinite(Number(n)) && Number(n) > 0 && out.push(Math.round(Number(n)));
  take(options.recommendedBudget?.low);
  take(options.recommendedBudget?.high);
  take(options.basic?.price);
  take(options.recommended?.price);
  take(options.smaller?.price);
  take(options.total);
  take(options.range?.low);
  take(options.range?.high);
  for (const part of Array.isArray(options.parts) ? options.parts : []) take(part?.price);
  return out;
};

/**
 * Every ₹ amount the bot may show: table prices (low, high, Basic, Recommended per row), the caller's
 * allowedPrices, the lead's options / chosen amount / own budget, add-on prices; each with its GST, its
 * total with GST and its 3 payment parts (base, GST, total). Sums of two allowed prices (combo totals) too.
 */
export const allowedPriceSet = ({ table = null, allowedPrices = [], lead = null, brief = null, addOns = null } = {}) => {
  const priceTable = priceTableOf(table);
  const rate = Number.isFinite(priceTable.gstRate) ? priceTable.gstRate : GST_RATE;
  let base = [];
  try {
    base = tablePrices(priceTable);
  } catch {
    base = [];
  }
  const extra = [
    ...(Array.isArray(allowedPrices) ? allowedPrices : []),
    ...numbersOfOptions(lead?.options),
    lead?.amount,
    brief?.budget,
    lead?.brief?.budget,
    ...Object.values(addOns?.offers || {}).map((o) => o?.fromPrice),
  ]
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .map(Math.round);
  const sums = [];
  for (let i = 0; i < extra.length; i += 1) for (let j = i + 1; j < extra.length; j += 1) sums.push(extra[i] + extra[j]);
  const set = new Set();
  for (const value of [...base, ...extra, ...sums]) {
    if (!Number.isFinite(value) || value <= 0) continue;
    const gst = Math.round(value * rate);
    [value, gst, value + gst].forEach((n) => set.add(n));
    try {
      for (const part of installments(value, rate)) [part.base, part.gst, part.total].forEach((n) => set.add(n));
    } catch {
      // ignore
    }
  }
  return set;
};

const isAllowed = (value, set) => {
  if (set.has(value)) return true;
  for (const n of set) if (Math.abs(n - value) <= 1) return true;
  return false;
};

// ---------------------------------------------------------------- text rules

const stripUrls = (text) => String(text ?? "").replace(/https?:\/\/\S+|www\.\S+/gi, " ");
const sentencesOf = (text) =>
  stripUrls(text)
    .split(/(?<=[.!?।？])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
const isQuestionSentence = (s) => /[?？]/.test(s);

const BUDGET_Q_RE =
  /\bbudget\b|बजट|how much (?:can|do|would|will|are) you (?:want to |like to |willing to |able to |planning to )?(?:spend|pay|invest|afford)|(?:willing|able|ready|planning) to (?:spend|pay|invest)|price range (?:in mind|you have)|\bafford\b|kitna (?:kharch|kharcha|spend|invest|pay|paisa|laga sakte)|kitne (?:paise|rupaye|rupees) (?:kharch|laga|de)|कितना (?:खर्च|पैसा)/iu;
// round 6 (R4): also "I just need to know your budget", "apna budget batayein", "अपना बजट बताइए".
const BUDGET_ASK_RE =
  /\b(?:tell|share|send|give|let) (?:me |us )?(?:know )?(?:your |the )?budget\b|\b(?:need|want|like|have) to (?:know|understand|hear)\b[^.!?\n]{0,40}\bbudget\b|budget (?:batao|bataiye|bataye|batayein|bata do|bata dijiye|kya hai|kitna hai|kya rahega)|बजट (?:बताइए|बताओ|बताएं|बताएँ|क्या है|कितना)/iu;
const TIMELINE_Q_RE =
  /\b(?:timeline|deadline|time ?frame|turnaround|by when|how soon|launch date|go[- ]live|start date|due date)\b|when (?:do|would|will|should|did) you (?:need|want|like|plan|expect)|when should (?:it|this|we|the \w+) (?:be|go|start|launch|finish|get)|kab tak|kab chahiye|kab ready|kitne din(?: mein)? chahiye|कब तक|कब चाहिए/iu;
const TIMELINE_ASK_RE = /\b(?:tell|share|let) (?:me |us )?(?:know )?(?:your |the )?(?:deadline|timeline)\b|(?:deadline|timeline) (?:batao|bataiye|kya hai)/iu;
const TECH_Q_RE =
  /\b(?:tech(?:nology)? stack|techstack|technolog(?:y|ies)|frameworks?|programming|coding|codebase|databases?|cms|wordpress|shopify|woocommerce|wix|squarespace|webflow|react|angular|vue|next\.?js|node(?:\.?js)?|php|laravel|django|flutter|kotlin|swift|java|python|mysql|mongodb|firebase|aws|hosting provider|server)\b|टेक्नोलॉजी|फ्रेमवर्क/iu;
const PLATFORM_Q_RE = /\bplatforms?\b|प्लेटफ़ॉर्म|प्लेटफॉर्म/iu;
const PLATFORM_OK_RE = /instagram|insta\b|facebook|\bfb\b|youtube|linkedin|whatsapp|android|iphone|\bios\b|google|\bmeta\b|twitter|phone|इंस्टाग्राम|फ़ेसबुक/iu;
const FREELANCER_RE = /freelanc|फ्रीलांस|फ़्रीलांस|फ्रीलान्स/iu;
const REPLACE_EXPERT_RE =
  /\b(?:replace|change|swap|switch)\s+(?:the |your |an |that |this )?expert|\b(?:new|another|different|other) expert (?:if|when|in case)|expert (?:can|could|will) be (?:replaced|changed|swapped)|expert (?:badal|change kar)|(?:dusra|doosra) expert|एक्सपर्ट बदल|दूसरा एक्सपर्ट/iu;
const EXPERT_PAY_RE =
  /experts?(?:'s)? (?:is |are |gets? |will be |will get )?paid|\bpay(?:s|ing)? (?:the |your |our )?experts?\b|experts? (?:earn|earns|share|commission|payout)|\bcommission\b|\bpayout\b|expert ko (?:payment|paisa|paise)|एक्सपर्ट को (?:पैसा|पेमेंट)/iu;
const PROMISE_RE =
  /\bguarantee(?:d|s)?\b|\bwarranty\b|\bassured\b|100\s?%|money[- ]back|गारंटी|पक्का|\bpakka\b|first page (?:of|on) google|rank (?:#?1|first|number one|on top)|double your (?:sales|customers|business)|unlimited (?:changes|revisions|edits)|free (?:mock[- ]?ups?|samples?|demo|design|logo|hosting|domain|trial)|\blifetime\b/iu;
const REFUND_RE = /refund|money back|\bwapas\b|वापस|रिफ़ंड|रिफंड|comes back|get (?:it|your money|the money) back|\bback\b.*20\s?%|20\s?%.*\bback\b/iu;
const NO_EXPERT_REFUND_RE = /48\s*(?:hours|hrs|ghante|घंटे)/iu;
const REFUND_POLICY_RE = /refund policy|\/refund-policy/iu;
const URGENCY_RE =
  /\b(?:only today|today only|just today|hurry|limited (?:time|offer|period|slots?|seats?|spots?|stock)|last chance|offer ends|ends (?:today|tonight|soon)|expir(?:es|ing) (?:today|soon|tonight|in)|act (?:now|fast)|don'?t miss|before it'?s too late|few (?:slots|spots|seats) left|grab (?:it|now)|jaldi karo|jaldi kijiye|sirf aaj|offer khatam)\b|\d+\s*(?:hours?|hrs?|minutes?|mins?|ghante)\s*(?:left|remaining|baaki)|जल्दी करें|जल्दी कीजिए|सिर्फ़? आज|ऑफ़र खत्म/iu;
const PAY_PUSH_RE = /\b(?:pay now|complete (?:the |your )?payment|make (?:the |your )?payment|abhi pay|payment kar (?:do|dijiye|dein))\b|पेमेंट कर दीजिए/iu;
const JARGON_WORDS_RE =
  /\b(?:tech ?stack|back[- ]?end|front[- ]?end|frameworks?|databases?|deployment|deploy|scalab(?:le|ility)|devops|microservices?|repository|javascript|webhooks?|server[- ]side|cloud infrastructure)\b/i;
const JARGON_ACRONYMS_RE = /\b(?:APIs?|CRM|ERP|SaaS|CMS|SDKs?|MVP|KPIs?|ROI|UI\/UX|UX|JSON|SQL|HTML|CSS)\b/;
const KNOWN_NAME_Q_RE = /\b(?:business|brand|company|shop|store|cafe|restaurant|clinic)(?:'s)? name\b|\bnaam kya\b|नाम क्या/iu;
const KNOWN_CITY_Q_RE = /\bwhich city\b|\bwhat city\b|\bwhere are you (?:located|based)\b|kis (?:city|shehar)|किस शहर|कौन सा शहर/iu;
const KNOWN_URL_Q_RE = /\bwebsite (?:link|url|address)\b|\blink (?:of|to) your website\b|website ka link|वेबसाइट का लिंक/iu;
const KNOWN_BUSINESS_Q_RE = /\bwhat(?:'s| is) your business\b|\bwhat (?:kind|type) of business\b|aapka business kya|आपका बिज़नेस क्या/iu;
const BRAND_WORDS_RE = /\b(?:Catalance|WhatsApp|Google(?: Maps| Business Profile)?|Instagram|Facebook|YouTube|LinkedIn|Shopify|WooCommerce|iPhone|Android|Meta|SEO|GST|UPI|PDF|OK|Okhla|Delhi|New Delhi)\b/g;

const quote = (s) => `"${String(s).slice(0, 60)}"`;

const languageProblem = (text, language) => {
  const clean = stripUrls(text).replace(BRAND_WORDS_RE, " ").replace(/₹\s*[\d,.]+\+?/g, " ");
  const letters = (clean.match(/\p{L}/gu) || []).length;
  if (letters < 12) return null;
  const share = devanagariShare(clean);
  const markers = hinglishScore(clean);
  if (language === "hi" && share < 0.4) return "Wrong language: the lead writes Hindi, so reply in Hindi (Devanagari script).";
  if (language === "en" && (share > 0.1 || markers >= 2)) return "Wrong language: the lead writes English, so reply in plain English.";
  if (language === "hinglish") {
    if (share > 0.2) return "Wrong language: the lead writes Hinglish, so reply in Hindi written in Roman letters (Hinglish), not Devanagari.";
    if (markers === 0 && letters >= 25) return "Wrong language: the lead writes Hinglish, so reply in Hinglish (Roman Hindi, e.g. \"aapka\", \"chahiye\", \"hai\").";
  }
  return null;
};

/**
 * Hard rules on one text. Sync and cheap. `ai` turns on the AI-only rules (one question, length, pushing
 * payment, refund wording). Returns precise problem strings that can be fed back to the model.
 */
export const ruleProblems = (text, { language = "en", ai = true, kind = null, brief = null, allowed = null, samples = null, label = false } = {}) => {
  const problems = [];
  const source = String(text ?? "");
  if (!source.trim()) return ["Empty message."];
  const lang = normalizeLanguage(language);
  const sentences = sentencesOf(source);
  const questions = sentences.filter(isQuestionSentence);

  for (const s of questions) {
    if (BUDGET_Q_RE.test(s)) problems.push(`Asks for a budget (${quote(s)}). Never ask the budget; the bot recommends one from the price table.`);
    if (TIMELINE_Q_RE.test(s)) problems.push(`Asks about a timeline or deadline (${quote(s)}). Never ask when they need it.`);
    if (TECH_Q_RE.test(s)) problems.push(`Asks about technology (${quote(s.match(TECH_Q_RE)[0])}). Never ask about tech, platforms or frameworks; the expert decides.`);
    else if (PLATFORM_Q_RE.test(s) && !PLATFORM_OK_RE.test(s)) problems.push(`Asks which tech platform to use (${quote(s)}). Never ask about tech platforms.`);
  }
  if (BUDGET_ASK_RE.test(source)) problems.push("Asks the lead to share a budget. Never ask the budget.");
  if (TIMELINE_ASK_RE.test(source)) problems.push("Asks the lead for a deadline or timeline. Never ask that.");

  if (allowed) {
    const bad = parseMoney(source).filter((m) => !isAllowed(m.value, allowed));
    if (bad.length) {
      const pool = Array.isArray(samples) && samples.length ? samples : [...allowed].filter((n) => n >= 1000 && n % 500 === 0);
      const sample = [...new Set(pool)].sort((a, b) => a - b).slice(0, 10).map(inr).join(", ");
      problems.push(`Price ${bad.map((m) => m.raw).join(", ")} is not from the price table. Use only prices from the table${sample ? ` (e.g. ${sample})` : ""}, or none.`);
    }
  }
  if (FREELANCER_RE.test(source)) problems.push('Uses the word "freelancer". Say "expert" instead.');
  if (REPLACE_EXPERT_RE.test(source)) problems.push("Says the expert can be replaced or changed. Never say that.");
  if (EXPERT_PAY_RE.test(source)) problems.push("Talks about how experts are paid. Never mention that.");
  const promise = source.match(PROMISE_RE);
  if (promise) problems.push(`Makes a promise that is not in Catalance's facts (${quote(promise[0])}). Remove it.`);
  const urgency = source.match(URGENCY_RE);
  if (urgency) problems.push(`Urgency or pressure line (${quote(urgency[0])}). Remove it; never push.`);
  const jargon = source.match(JARGON_ACRONYMS_RE) || source.match(JARGON_WORDS_RE);
  if (jargon) problems.push(`Uses jargon ${quote(jargon[0])}. Use plain everyday words.`);

  if (!label) {
    const wrong = languageProblem(source, lang);
    if (wrong) problems.push(wrong);
  }

  if (ai && !label) {
    const marks = (stripUrls(source).match(/[?？]/g) || []).length;
    if (marks > 1) problems.push(`Asks ${marks} questions. Ask exactly one question.`);
    if (source.length > MAX_AI_CHARS) problems.push(`Too long (${source.length} characters). Keep it to one or two short lines, under ${MAX_AI_CHARS} characters.`);
    if (PAY_PUSH_RE.test(source)) problems.push("Pushes the lead to pay. Never ask for payment in a free reply; the pay link is sent separately.");
    for (const s of sentencesOf(source)) {
      if (!REFUND_RE.test(s)) continue;
      // The only refund the bot promises is the 48 h one; anything else is the website's Refund Policy.
      const policy = REFUND_POLICY_RE.test(s);
      const noExpert = NO_EXPERT_REFUND_RE.test(s);
      if (!policy && !noExpert) problems.push(`Mentions a refund in words that are not Catalance's (${quote(s)}). Only say: "If we can't assign an expert within 48 hours of your 20% advance, you get a full refund." For anything else, point to the Refund Policy.`);
      else if (noExpert && !policy && kind !== "answer") problems.push("Mentions the 48-hour no-expert refund without being asked. Only mention it when the lead asks.");
    }
    const b = brief || {};
    for (const s of questions) {
      if (b.businessName && KNOWN_NAME_Q_RE.test(s)) problems.push(`Asks for the business name again; it is known: ${quote(b.businessName)}.`);
      if (b.city && KNOWN_CITY_Q_RE.test(s)) problems.push(`Asks for the city again; it is known: ${quote(b.city)}.`);
      if (b.websiteUrl && KNOWN_URL_Q_RE.test(s)) problems.push(`Asks for the website link again; it is known: ${quote(b.websiteUrl)}.`);
      if (b.business && KNOWN_BUSINESS_Q_RE.test(s)) problems.push(`Asks what the business is again; it is known: ${quote(b.businessText || b.business)}.`);
    }
  }
  return [...new Set(problems)];
};

// ---------------------------------------------------------------- fixed-text recognition

let templateMatchers = null;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normSpaces = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const matchers = () => {
  if (templateMatchers) return templateMatchers;
  templateMatchers = allTemplates()
    .map((tpl) => {
      const parts = normSpaces(tpl).split(/\{[a-zA-Z_]+\}/);
      const body = parts.map((p) => escapeRe(p).replace(/ /g, "\\s*")).join("[^\\n]{0,160}?");
      try {
        return new RegExp(body, "giu");
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.source.length - a.source.length);
  return templateMatchers;
};

/** True when the text is made only of fixed answers.js / question-bank templates (with vars filled in). */
export const isFixedText = (text) => {
  let rest = normSpaces(text);
  if (!rest) return false;
  for (const re of matchers()) {
    re.lastIndex = 0;
    if (re.test(rest)) {
      re.lastIndex = 0;
      rest = rest.replace(re, " ");
    }
  }
  rest = stripUrls(rest).replace(/₹\s*[\d,.]+\+?/g, " ");
  return (rest.match(/\p{L}/gu) || []).length <= 3;
};

// ---------------------------------------------------------------- WhatsApp message parts

const messageParts = (message = {}) => {
  if (typeof message === "string") return { body: message, titles: [], rows: [], limits: [] };
  const limits = [];
  const titles = [];
  const rows = [];
  let body = "";
  if (message.type === "text") {
    body = message.text?.body ?? "";
    if (body.length > META.textBody) limits.push(`Text is ${body.length} characters; WhatsApp allows ${META.textBody}.`);
  } else if (message.type === "interactive") {
    const it = message.interactive || {};
    body = it.body?.text ?? "";
    if (!body.trim()) limits.push("Interactive message has an empty body.");
    if (body.length > META.interactiveBody) limits.push(`Body is ${body.length} characters; WhatsApp allows ${META.interactiveBody}.`);
    const header = it.header?.text ?? "";
    if (header.length > META.header) limits.push(`Header is ${header.length} characters; max ${META.header}.`);
    const footer = it.footer?.text ?? "";
    if (footer.length > META.footer) limits.push(`Footer is ${footer.length} characters; max ${META.footer}.`);
    if (it.type === "button") {
      const buttons = (it.action?.buttons || []).map((b) => b?.reply || {});
      if (buttons.length > META.buttons) limits.push(`${buttons.length} buttons; WhatsApp allows ${META.buttons}.`);
      if (!buttons.length) limits.push("Button message without buttons.");
      const seenIds = new Set();
      const seenTitles = new Set();
      buttons.forEach((b, i) => {
        const title = String(b.title ?? "");
        titles.push(title);
        if (!title.trim()) limits.push(`Button ${i + 1} has no title.`);
        if (title.length > META.buttonTitle) limits.push(`Button ${i + 1} title ${quote(title)} is ${title.length} characters; max ${META.buttonTitle}.`);
        if (seenIds.has(b.id)) limits.push(`Button ${i + 1} repeats id ${quote(b.id)}.`);
        if (seenTitles.has(title.toLowerCase())) limits.push(`Button ${i + 1} repeats title ${quote(title)}.`);
        seenIds.add(b.id);
        seenTitles.add(title.toLowerCase());
      });
    } else if (it.type === "list") {
      const button = String(it.action?.button ?? "");
      if (button.length > META.listButton) limits.push(`List button ${quote(button)} is ${button.length} characters; max ${META.listButton}.`);
      const all = (it.action?.sections || []).flatMap((s) => s?.rows || []);
      if (all.length > META.rows) limits.push(`${all.length} list rows; WhatsApp allows ${META.rows}.`);
      if (!all.length) limits.push("List message without rows.");
      all.forEach((r, i) => {
        const title = String(r?.title ?? "");
        rows.push(title);
        if (r?.description) rows.push(String(r.description));
        if (!title.trim()) limits.push(`Row ${i + 1} has no title.`);
        if (title.length > META.rowTitle) limits.push(`Row ${i + 1} title ${quote(title)} is ${title.length} characters; max ${META.rowTitle}.`);
        if (String(r?.description ?? "").length > META.rowDescription) limits.push(`Row ${i + 1} description is too long; max ${META.rowDescription}.`);
      });
    } else if (it.type === "cta_url") {
      const display = String(it.action?.parameters?.display_text ?? "");
      titles.push(display);
      if (display.length > META.ctaText) limits.push(`Link button ${quote(display)} is ${display.length} characters; max ${META.ctaText}.`);
      const url = String(it.action?.parameters?.url ?? "");
      if (!/^https:\/\//i.test(url)) limits.push("Link button URL must start with https://.");
    }
  } else if (message && (message.body || message.text)) {
    body = String(message.body ?? message.text ?? "");
    for (const b of message.buttons || []) titles.push(String(b?.title ?? ""));
    for (const r of message.rows || []) rows.push(String(r?.title ?? ""));
    if ((message.buttons || []).length > META.buttons) limits.push(`${message.buttons.length} buttons; WhatsApp allows ${META.buttons}.`);
    titles.forEach((title, i) => title.length > META.buttonTitle && limits.push(`Button ${i + 1} title ${quote(title)} is ${title.length} characters; max ${META.buttonTitle}.`));
    if ((message.rows || []).length > META.rows) limits.push(`${message.rows.length} list rows; WhatsApp allows ${META.rows}.`);
  }
  return { body, titles, rows, limits };
};

// ---------------------------------------------------------------- the checker

const JUDGE_SYSTEM = [
  "You review one WhatsApp message that Catalance's sales assistant wants to send to a lead (Catalance: businesses hire experts here).",
  "Approve it only if ALL are true:",
  "1. It fits what the lead just said and the current step.",
  "2. Plain, friendly, short words a small-business owner understands; not pushy.",
  "3. It does not ask again for a detail listed in KNOWN.",
  "4. Every fact, promise, number and price in it appears in FACTS or PRICES (anything else is invented).",
  "5. It never asks for a budget, a deadline or a technology choice, and never says \"freelancer\".",
  'Return {"ok": true|false, "problems": ["short, specific instruction to fix it", ...]} (empty problems when ok).',
].join("\n");

export const createReplyChecker = ({ llm = null, settings = null, logger = console, judge = true, model = null, judgeTimeoutMs = 5000 } = {}) => {
  const log = logger || console;

  const loadContext = async (ctx = {}) => {
    const table = ctx.priceTable || (await readSetting(settings, SETTING_KEYS.PRICE_TABLE, null));
    const addOns = await readSetting(settings, SETTING_KEYS.ADD_ONS, null);
    const flow = (await readSetting(settings, SETTING_KEYS.FLOW, null)) || {};
    const brief = ctx.brief || ctx.lead?.brief || null;
    const allowed = allowedPriceSet({ table, allowedPrices: ctx.allowedPrices, lead: ctx.lead, brief, addOns });
    const own = [...(Array.isArray(ctx.allowedPrices) ? ctx.allowedPrices : []), ...numbersOfOptions(ctx.lead?.options)].map(Number).filter((n) => n > 0);
    let samples = own;
    if (!samples.length) {
      try {
        samples = tablePrices(priceTableOf(table));
      } catch {
        samples = [];
      }
    }
    return { table: priceTableOf(table), allowed, samples, flow, brief };
  };

  const priceLines = (table) =>
    priceTableOf(table)
      .rows.slice(0, 30)
      .map((r) => `${r.service}: ${r.scenario} ${inr(r.low)} to ${inr(r.high)}${r.openEnded ? "+" : ""}${r.unit === "month" ? " a month" : ""}, ${r.time}`)
      .join("\n");

  const runJudge = async (text, ctx, loaded) => {
    const brief = loaded.brief || {};
    const known = Object.fromEntries(
      Object.entries({
        services: brief.services,
        business: brief.businessText || brief.business,
        businessName: brief.businessName,
        city: brief.city,
        websiteUrl: brief.websiteUrl,
        ...Object.fromEntries(Object.entries(brief.topics || {}).map(([k, v]) => [k, v?.a ?? v])),
      }).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length))
    );
    const out = await askJsonWithin(
      llm,
      {
        system: JUDGE_SYSTEM,
        user: {
          language: ctx.language || ctx.lead?.language || "en",
          step: ctx.stage || ctx.lead?.stage || null,
          kind: ctx.kind || "free",
          leadSaid: ctx.leadText ? String(ctx.leadText).slice(0, 400) : null,
          KNOWN: known,
          FACTS: factLines(),
          PRICES: `${priceLines(loaded.table)}\nAll prices + 18% GST. Default payment plan: ${getAnswer("payment_plan_short", "en")}; a service can have its own plan (websites: ${describePaymentPlan(WEBSITE_PAYMENT_PLAN)}).`,
          message: text,
        },
        maxTokens: 220,
        temperature: 0,
        model: model || loaded.flow?.judgeModel || null,
      },
      judgeTimeoutMs,
      log
    );
    if (!out || typeof out.ok !== "boolean") {
      if (out !== null) log?.warn?.("[WhatsApp Sales] judge reply unusable, passing on rules");
      return null;
    }
    const problems = (Array.isArray(out.problems) ? out.problems : [])
      .map((p) => String(p ?? "").trim().slice(0, 240))
      .filter(Boolean)
      .slice(0, 4);
    return { ok: out.ok, problems: out.ok ? [] : problems.length ? problems.map((p) => `Judge: ${p}`) : ["Judge: not approved; make it shorter, plainer and closer to what the lead said."] };
  };

  /** Rules (+ judge for AI text). Never throws. */
  const checkText = async (text, ctx = {}) => {
    try {
      const loaded = await loadContext(ctx);
      const language = ctx.language || ctx.lead?.language || "en";
      const fixed = ctx.source === "fixed" || (ctx.source !== "ai" && ctx.ai !== true && isFixedText(text));
      const problems = ruleProblems(text, { language, ai: !fixed, kind: ctx.kind, brief: loaded.brief, allowed: loaded.allowed, samples: loaded.samples });
      if (fixed) {
        if (problems.length) log?.warn?.("[WhatsApp Sales] fixed text broke a rule (sent anyway):", problems.join(" | "));
        return { ok: true, problems, by: "rules" };
      }
      if (problems.length) return { ok: false, problems, by: "rules" };
      const useJudge = judge && ctx.judge !== false && loaded.flow?.aiJudge !== false && llm && typeof llm.complete === "function";
      if (!useJudge) return { ok: true, problems: [], by: "rules" };
      const verdict = await runJudge(String(text), ctx, loaded);
      if (!verdict) return { ok: true, problems: [], by: "rules" };
      return { ok: verdict.ok, problems: verdict.problems, by: "judge" };
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] checkText failed:", error?.message || error);
      const problems = ruleProblems(text, { language: ctx.language || "en", ai: ctx.source === "ai" });
      return { ok: problems.length === 0, problems, by: "rules" };
    }
  };

  /** A built WhatsApp message: Meta limits (always block) + text rules on the body and on every title. */
  const checkMessage = async (message, ctx = {}) => {
    try {
      const { body, titles, rows, limits } = messageParts(message);
      const bodyCheck = body ? await checkText(body, ctx) : { ok: true, problems: [], by: "rules" };
      const loaded = await loadContext(ctx);
      const labelProblems = [...titles, ...rows].flatMap((title) =>
        ruleProblems(title, { language: ctx.language, ai: false, label: true, allowed: loaded.allowed }).map((p) => `Button/row ${quote(title)}: ${p}`)
      );
      const problems = [...limits, ...labelProblems, ...bodyCheck.problems];
      const blocking = limits.length > 0 || labelProblems.length > 0 || !bodyCheck.ok;
      return { ok: !blocking, problems, by: bodyCheck.by };
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] checkMessage failed:", error?.message || error);
      return { ok: true, problems: [], by: "rules" };
    }
  };

  /**
   * AI writes (generate(problems) → text|null), the checker approves; one retry with the problems fed
   * back; then the fixed fallback. Never throws. timeBudgetMs stops a retry that would start too late.
   */
  const guard = async ({ generate, fallback, ctx = {}, maxAttempts = 2, timeBudgetMs = 9000, attemptTimeoutMs = 7000 } = {}) => {
    const started = Date.now();
    let problems = [];
    for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt += 1) {
      if (attempt > 1 && Date.now() - started > timeBudgetMs / 2) break;
      let text = null;
      try {
        text = typeof generate === "function" ? await withTimeout(() => generate(problems.slice()), attemptTimeoutMs, null) : null;
      } catch {
        text = null;
      }
      text = typeof text === "string" ? text.trim() : "";
      if (!text) break; // the model failed; a retry would cost time for nothing
      const verdict = await checkText(text, { ...ctx, source: "ai" });
      if (verdict.ok) return { text, by: "ai", problems: [] };
      problems = verdict.problems;
      log?.info?.("[WhatsApp Sales] reply rejected:", problems.join(" | "));
    }
    let text = "";
    try {
      text = typeof fallback === "function" ? await fallback(problems) : fallback;
    } catch {
      text = "";
    }
    return { text: Array.isArray(text) ? text.join("\n") : String(text ?? ""), by: "fallback", problems };
  };

  return { checkText, checkMessage, guard };
};
