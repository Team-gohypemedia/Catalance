// Round 8 (P1, senior's "Catalance launch: final fix list" 4.3): attempts to take payment or contact off
// Catalance. "An expert writing 'pay me directly on UPI, 20% discount, no need to go through Catalance' is
// filed as a money question. Mark it as a policy breach, warn the expert in the chat, and alert the manager."
//
// engine.js handleMessage runs this BEFORE the request for a person and the money path, for messages from the
// client and from the expert:
//   1. detection is deterministic first (detectPolicyBreach: pay directly, outside Catalance, UPI me, my
//      number, a discount if you pay me, and the contact or payment details the project chat hides), with the
//      chat reader's AI as a backup (chat-reader.js: tag.policyBreach, only for messages with a weaker cue);
//   2. the writer gets a polite, firm warning in the project chat (Messages, "Pay or talk outside Catalance":
//      policy.warn_expert / policy.warn_client; kind POLICY_WARNING, chat only, at most once per person within
//      Rules holdingReplyGapMinutes, sent even when client messages are drafts);
//   3. the manager gets a POLICY_BREACH decision through the usual alert path (raiseEscalation: Rules, Who
//      handles each event, "Someone tries to pay or talk outside Catalance": "The manager" by default, never
//      "AI only"). One open decision per person: a repeat while it is open is added to it, not alerted again.
//   The message is then not treated as a money question or a request for a person. An expert's status reply or
//   a client's approval in the same message still counts (engine.js).
// Rules switch: "Catch attempts to pay or talk outside Catalance" (policyBreachCheck, on by default). Off: the
// message is handled exactly as before.
//
// Privacy: the AI reads chat messages with contact details already hidden (chat-reader.js loadNewMessages,
// "[hidden]"), the quote in the decision is masked again, and the warning names no number, email or payment
// detail. The project chat is ONE conversation shared by the client, the expert and the team (messenger.js
// projectChatServiceKey), so the breach itself was already in front of the other side (with its contact
// details hidden by the chat privacy switch) and the warning goes to that same chat, where both see it. It is
// sent nowhere else, so the client never gets the expert's warning on WhatsApp or email, and the other way round.
//
//   detectPolicyBreach(text, { contactKinds, role }) → { breach, kinds, cue }            (pure, either side;
//     role CLIENT: the client's OWN payment details ("my UPI is ..., is the payment done?", "refund to my
//     account") are a money question for a person, not a breach, so they stay on the money path)
//   looksOffPlatform(text)                           → true when a weaker cue is there (the reader's AI decides)
//   breachWords(kinds)                               → "asked to be paid outside Catalance and ..." (plain)
//   policyBreachEscalation({ projectTitle, message, role, kinds, how }) → decision spec (type POLICY_BREACH)
//   policyWarning({ role, project, brain, language }) → composed (the fixed warning text)
//   createPolicyBreaches(deps) → { enabled(ctx), detect(ctx, message, tag), handle(ctx, message, breach) }

import { maskContactDetails } from "../../lib/contact-mask.js";
import { ESCALATION_STATUS, OUTBOX_KIND, SENDER_ROLE, CHANNEL } from "./constants.js";
import { createAiPmTexts, hasOverride } from "./brain/messages.js";
import { safeQuote, shortDateTime } from "./escalations.js";
import { checkOutgoing } from "./guard.js";
import { EVENT, POLICY_BREACH_TYPE } from "./event-handling.js";

export const BREACH_KIND = Object.freeze({
  PAY_OUTSIDE: "pay_outside", // pay directly, UPI me, my bank account, cash
  SKIP_CATALANCE: "skip_catalance", // no need to go through Catalance, outside Catalance, save the platform fee
  DISCOUNT: "discount_outside", // a discount or a lower price for paying outside
  PAYMENT_DETAILS: "payment_details", // a UPI id, an outside payment link or bank details in the message (hidden by the chat)
  CONTACT_OUTSIDE: "contact_outside", // call me on, my number is, WhatsApp me, a chat app link or handle
  ASKS_CONTACT: "asks_contact", // share your number, what is your WhatsApp
  REPORTED: "reported", // says the other side asked to pay or talk outside ("the expert asked me to pay directly")
  READER: "reader", // the chat reader's AI read it as an attempt (backup)
});

const KIND_WORDS = Object.freeze({
  pay_outside: "asked for payment outside Catalance",
  skip_catalance: "said to skip Catalance",
  discount_outside: "offered a lower price for paying outside Catalance",
  payment_details: "shared payment details",
  contact_outside: "offered contact outside Catalance",
  asks_contact: "asked the other side for contact details",
  reported: "says the other side asked to pay or talk outside Catalance",
  reader: "tried to take payment or contact outside Catalance",
});

const WHATSAPP_PREFIX_RE = /^\s*\[via WhatsApp\]\s*/i;
const normalize = (text) =>
  String(text ?? "")
    .replace(WHATSAPP_PREFIX_RE, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

// ------------------------------------------------------------------ deterministic rules (English + Hinglish)

const APPS = String.raw`(?:upi|gpay|g\s?pay|google\s?pay|phone\s?pe|phonepe|paytm|bhim|neft|imps|rtgs|bank(?:\s+transfer)?|cash|my\s+(?:bank\s+)?account|qr(?:\s+code)?)`;
const PAY = String.raw`(?:pay|paying|payment|payments|transfer|send\s+(?:the\s+)?(?:money|amount|payment))`;
const ME = String.raw`(?:me|us|him|her|to\s+me|mujhe|muje|mereko|you|u|to\s+you|aapko|apko|tumhe|tumko)`;

// Payment away from Catalance. Checked sentence by sentence; a sentence that says it is through Catalance
// (the link, the website, Razorpay) or denies it ("never pay outside") does not count.
const PAY_OUTSIDE_RES = [
  new RegExp(String.raw`\b${PAY}\s+(?:${ME}\s+)?(?:directly|direct|personally|privately|separately|offline|outside|off\s+the\s+record)\b`),
  /\b(?:direct|personal|private|offline|separate|outside)\s+(?:payment|transfer|deal)\b/,
  new RegExp(String.raw`\b${PAY}\s+(?:${ME}\s+)?(?:directly\s+)?(?:on|via|through|thru|by|in|with|using|to|into)\s+(?:my\s+|our\s+)?${APPS}\b`),
  /\b(?:upi|gpay|g\s?pay|google\s?pay|phone\s?pe|phonepe|paytm)\s+(?:me|kar\s+do|kardo|karo|kar\s+dena|kar\s+dijiye|karna)\b/,
  /\bmy\s+(?:upi|gpay|google\s?pay|phonepe|phone\s?pe|paytm|qr(?:\s+code)?|bank\s+account|bank\s+details|account\s+(?:number|no\.?|details))\b/,
  /\b(?:cash\s+(?:payment|me|de\s+do|dedo)|pay\s+(?:in|by|with)\s+cash|in\s+cash)\b/,
  /\bscan\s+(?:my|this|the)\s+qr\b/,
  // asking for the other side's payment details (round 8 (P1): "what is your UPI id?")
  /\b(?:share|send|give|drop|tell)\s+(?:me\s+)?(?:your|ur|apna|aapka|apka)\s+(?:upi|gpay|g\s?pay|google\s?pay|phonepe|phone\s?pe|paytm|qr(?:\s+code)?|bank\s+(?:account|details)|account\s+(?:number|no\.?|details))\b/,
  /\b(?:what(?:'s|\s+is)|whats)\s+(?:your|ur)\s+(?:upi|gpay|g\s?pay|google\s?pay|phonepe|phone\s?pe|paytm|bank\s+account|account\s+(?:number|no\.?))\b/,
  /\b(?:aapka|apka|tumhara|apna)\s+(?:upi|gpay|phonepe|paytm|account)\s+(?:id\s+|number\s+)?(?:kya|de\s+do|dedo|bhejo|bhej\s+do|share|do|dijiye)\b/,
  // Hinglish
  /\b(?:seedha|sidha|direct)\s+(?:mujhe\s+|muje\s+|mereko\s+)?(?:payment|pay|paise|paisa|transfer|bhej)/,
  /\b(?:mere|meri|mera)\s+(?:upi|account|khate|khata|gpay|phonepe|paytm|number)\s+(?:pe|par|me|mein|main)\s+(?:payment|pay|paise|paisa|bhej|transfer|daal|dal)/,
  /\b(?:bahar|baahar)\s+(?:se\s+)?(?:payment|pay|deal|kaam|transfer)\b/,
];

// Going around Catalance. These need no money word ("no need to go through Catalance"). SKIP_SELF_NEGATED
// carry their own "no need" / "not" / "bina", so a "no" before them does not deny them; SKIP_RES are denied
// by a "never" or "not" just before ("I never take payment outside Catalance").
const SKIP_RES = [
  /\b(?:outside|off|without|bypass(?:ing)?|skip(?:ping)?|avoid(?:ing)?|around|leave|leaving)\s+(?:of\s+)?(?:the\s+)?(?:catalance|platform)\b/,
  /\boff[\s-]platform\b/,
  /\b(?:save|avoid|skip|cut)\s+(?:the\s+|on\s+)?(?:catalance'?s?|platform|site|website)\s+(?:fee|fees|commission|cut|charges?|share)\b/,
  /\b(?:catalance|platform)\s+(?:fee|fees|commission|cut|charges?)\b.{0,40}\b(?:save|avoid|skip|bach)/,
  /\bcommission\s+bach/,
];
const SKIP_SELF_NEGATED = [
  /\bno\s+need\s+(?:to\s+|for\s+)?(?:go\s+|going\s+|pay\s+|paying\s+|use\s+|using\s+)?(?:through\s+|via\s+|thru\s+|on\s+|with\s+)?(?:the\s+)?(?:catalance|platform)\b/,
  /\b(?:don'?t|do\s+not|dont)\s+(?:need\s+to\s+)?(?:go|pay|deal|work)\s+(?:through|via|thru|on)\s+(?:the\s+)?(?:catalance|platform)\b/,
  /\bno\s+(?:catalance|platform)\s+(?:fee|fees|commission|cut|charges?)\b/,
  /\b(?:catalance|platform)\s+(?:fee|fees|commission|cut|charges?)\b.{0,40}\bno\s+need\b/,
  // Hinglish
  /\bcatalance\s+(?:ke\s+|se\s+)?(?:bina|bahar|baahar)\b/,
  /\bcatalance\s+(?:ko\s+)?(?:beech\s+(?:mein|me)\s+)?(?:mat|na)\s+(?:lao|dalo|daalo|lana)\b/,
];

// Someone tells on the other side ("the expert asked me to pay him directly", "client ne mujhe seedha payment
// karne ko bola"): a breach to report, not theirs.
const REPORTED_HINGLISH_RE = /\b(?:client|expert|unhone|usne|unho\s+ne|us\s+ne)\s*(?:ne\s+)?(?:mujhe|muje|humein|hume)?\b.{0,50}\b(?:bola|boli|bole|kaha|kahi|maanga|maangi|manga|mangi)\b/;
const REPORTED_RE =
  /\b(?:asked|asking|asks|told|telling|tells|wants|wanted|keeps\s+asking|is\s+asking|was\s+asking|bol\s+(?:raha|rahi|rahe)|bola|boli|keh\s+(?:raha|rahi|rahe)|kaha|maang\s+(?:raha|rahi|rahe))\b.{0,25}\b(?:me|us|mujhe|muje|humein|hume|hamein)\b.{0,25}\b(?:to\s+)?(?:pay|payment|transfer|call|contact|whatsapp|share|send|number|seedha|direct)/;

// A lower price for paying outside ("20% discount if you pay me directly").
const DISCOUNT_RES = [
  new RegExp(String.raw`\b(?:discount|\d{1,2}\s*%|cheaper|less|kam|sasta)\b.{0,60}\b(?:if|when|agar|jab)\b.{0,40}\b${PAY}\b.{0,30}\b(?:me|directly|direct|personally|outside|upi|cash|seedha|mujhe)\b`),
  new RegExp(String.raw`\b${PAY}\b.{0,30}\b(?:directly|direct|personally|outside|upi|cash|seedha)\b.{0,60}\b(?:discount|\d{1,2}\s*%\s*(?:off|less|discount|kam)|cheaper|sasta)\b`),
];

// Contact away from the chat: giving one's own, or asking for the other side's.
const CONTACT_RES = [
  /\b(?:call|ring|phone|text|sms|message|msg|ping|whatsapp|dm|contact|reach|email|mail)\s+me\s+(?:on|at|via|directly|personally|privately|outside)\b/,
  /\b(?:my|mera|meri)\s+(?:personal\s+|direct\s+|private\s+|own\s+)?(?:whatsapp|phone|mobile|cell|contact|telegram|email|e-mail|gmail|insta(?:gram)?)(?:\s+(?:number|no\.?|num|id|address|handle))?\s*(?:is|:|=|-|hai|he)\b/,
  /\b(?:my|mera)\s+(?:personal\s+|direct\s+)?(?:number|no\.?)\s*(?:is|:|=|-|hai|he)\b/,
  /\b(?:let'?s|lets|we\s+can|can\s+we|shall\s+we)\s+(?:talk|chat|connect|continue|discuss|speak)\s+(?:on|over|via|in)\s+(?:whatsapp|telegram|signal|phone|call|email|gmail|insta(?:gram)?)\b/,
  /\b(?:whatsapp|telegram)\s+(?:pe|par|me|mein)\s+(?:baat|msg|message|contact|aao|aa\s+jao|karo|kar\s+lo)\b/,
];
const ASK_CONTACT_RES = [
  /\b(?:share|send|give|drop|tell|dm)\s+(?:me\s+)?(?:your|ur|apna|aapka|apka)\s+(?:personal\s+|direct\s+|private\s+)?(?:whatsapp|phone|mobile|contact|number|email|e-mail|telegram|insta(?:gram)?)\b/,
  /\b(?:what(?:'s|\s+is)|whats)\s+(?:your|ur)\s+(?:personal\s+)?(?:whatsapp|phone|mobile|contact|number|email)\b/,
  /\b(?:aapka|apka|tumhara|tera|apna)\s+(?:whatsapp\s+|phone\s+|mobile\s+|contact\s+)?(?:number|no)\s+(?:kya|de\s+do|dedo|bhejo|bhej\s+do|share|do|dijiye)\b/,
  /\bnumber\s+(?:de\s+do|dedo|bhejo|bhej\s+do|share\s+karo|dijiye)\b/,
];

// The sentence says it stays on Catalance ("I'll pay directly through the link"). Not used when the same
// sentence also says to go around Catalance ("pay me on UPI, no need to go through Catalance").
const ON_PLATFORM_RE = /\b(?:through|via|thru|on|using|with|in|from)\s+(?:the\s+)?(?:catalance|payment\s+link|link|website|site|app|razorpay|portal|dashboard|platform)\b|\brzp\.io\b/;
const NEGATED_RE = /\b(?:not|never|don'?t|do\s+not|dont|won'?t|will\s+not|cannot|can'?t|no\s+need\s+to|nahi|nahin|mat|na)\b[^.?!]{0,25}$/;

const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);

/** The first rule in `rules` that matches a sentence not denied before the match. */
const firstCue = (sentence, rules, { allowNegated = false, accept = null } = {}) => {
  for (const rule of rules) {
    const match = rule.exec(sentence);
    if (!match) continue;
    if (!allowNegated && NEGATED_RE.test(sentence.slice(0, match.index))) continue;
    if (accept && !accept(match[0])) continue;
    return match[0];
  }
  return null;
};

const PAYMENT_DETAIL_KINDS = new Set(["upi", "payment_link", "bank"]);
// "my UPI", "my bank account", "mere account pe": the writer's own payment details.
const OWN_DETAILS_RE = /\b(?:my|our|mere|mera|meri)\s+(?:bank\s+)?(?:upi|gpay|google\s?pay|phonepe|phone\s?pe|paytm|qr|account|khate|khata|number|bank)\b/;
const notOwnDetails = (cueText) => !OWN_DETAILS_RE.test(cueText);
const CONTACT_LINK_KINDS = new Set(["contact_link", "handle"]);
const DIRECT_KINDS = new Set(["phone", "email"]);
// A phone number or an email on its own may be for the work (the website's contact page); with these words it is contact.
const CONTACT_WORD_RE =
  /\b(?:call|ring|phone|whatsapp|text|sms|message|msg|ping|reach|contact|email|mail|dm)\s+(?:me|us|him|her)\b|\b(?:my|mera|meri)\s+(?:personal\s+|direct\s+)?(?:number|no|phone|mobile|whatsapp|email|contact)\b|\b(?:talk|chat|connect)\s+(?:on|over)\b|\bbaat\s+kar/;

/**
 * Pure: does this message try to take payment or contact off Catalance? `contactKinds`: what the chat's
 * contact mask hid in the original text (chat-reader.js keeps it: phone | email | upi | contact_link |
 * payment_link | bank | handle). → { breach, kinds: [BREACH_KIND...], cue }
 */
export const detectPolicyBreach = (text, { contactKinds = [], role = null } = {}) => {
  const value = normalize(text);
  const client = role === SENDER_ROLE.CLIENT;
  const kinds = new Set();
  let cue = null;
  const note = (kind, found) => {
    if (!found) return;
    kinds.add(kind);
    if (!cue) cue = String(found).slice(0, 80);
  };
  for (const sentence of sentencesOf(value)) {
    const found = [];
    const skip = firstCue(sentence, SKIP_SELF_NEGATED, { allowNegated: true }) || firstCue(sentence, SKIP_RES);
    if (skip) found.push([BREACH_KIND.SKIP_CATALANCE, skip]);
    if (skip || !ON_PLATFORM_RE.test(sentence)) {
      // The client's own payment details are for a refund or a payment check: not a breach (money path).
      found.push([BREACH_KIND.PAY_OUTSIDE, firstCue(sentence, PAY_OUTSIDE_RES, { accept: client ? notOwnDetails : null })], [BREACH_KIND.DISCOUNT, firstCue(sentence, DISCOUNT_RES)]);
    }
    found.push([BREACH_KIND.CONTACT_OUTSIDE, firstCue(sentence, CONTACT_RES)], [BREACH_KIND.ASKS_CONTACT, firstCue(sentence, ASK_CONTACT_RES)]);
    const hits = found.filter(([, cueText]) => cueText);
    if (!hits.length) continue;
    // The words of this sentence are the other side's ask, told to us: one "reported" breach.
    const reported = REPORTED_RE.exec(sentence) || REPORTED_HINGLISH_RE.exec(sentence);
    if (reported) note(BREACH_KIND.REPORTED, hits[0][1]);
    else for (const [kind, cueText] of hits) note(kind, cueText);
  }
  const hidden = new Set((Array.isArray(contactKinds) ? contactKinds : []).map((kind) => String(kind || "").toLowerCase()));
  if (!client && [...hidden].some((kind) => PAYMENT_DETAIL_KINDS.has(kind))) note(BREACH_KIND.PAYMENT_DETAILS, "[payment details]");
  if ([...hidden].some((kind) => CONTACT_LINK_KINDS.has(kind))) note(BREACH_KIND.CONTACT_OUTSIDE, "[chat app link]");
  if ([...hidden].some((kind) => DIRECT_KINDS.has(kind)) && CONTACT_WORD_RE.test(value)) note(BREACH_KIND.CONTACT_OUTSIDE, "[contact details]");
  return { breach: kinds.size > 0, kinds: [...kinds], cue };
};

// Weaker cues: only these messages are sent to the reader's AI for a second look (chat-reader.js).
const SUSPECT_RE =
  /\b(?:direct(?:ly)?|outside|personal(?:ly)?|private(?:ly)?|offline|whatsapp|telegram|signal|upi|gpay|phonepe|paytm|cash|bank|account|number|contact|email|gmail|commission|platform|seedha|sidha|bahar)\b|\[hidden\]/;

/** True when the message has a weaker sign of an outside payment or contact (not decided by the rules). */
export const looksOffPlatform = (text) => SUSPECT_RE.test(normalize(text));

const roleWord = (role) => (role === SENDER_ROLE.CLIENT ? "client" : "expert");
const otherWord = (role) => (role === SENDER_ROLE.CLIENT ? "expert" : "client");

/** "asked for payment outside Catalance and shared payment details" (the kinds in plain words; `role`: the writer). */
export const breachWords = (kinds = [], role = null) => {
  const other = role ? `the ${otherWord(role)}` : "the other side";
  const words = [...new Set((Array.isArray(kinds) ? kinds : []).map((kind) => KIND_WORDS[kind]).filter(Boolean))].map((text) => text.replace("the other side", other));
  if (!words.length) return KIND_WORDS.reader;
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};
const PAYMENT_APP_RE = /\b(?:upi|gpay|g\s?pay|google\s?pay|phone\s?pe|phonepe|paytm|bhim|ifsc)\b/gi;

/**
 * The writer's words for the decision: contact details hidden again, money amounts and secrets redacted
 * (safeQuote), and short enough. When the words would stop the manager's alert (payment app names next to
 * "pay"), those names become "[payment app]"; if it still would, no quote (the chat has the message).
 */
export const breachQuote = (text, max = 220) => {
  const masked = maskContactDetails(String(text ?? "").replace(WHATSAPP_PREFIX_RE, "")).text;
  let quote = safeQuote(masked, max);
  if (!checkOutgoing(quote, { role: "PM" }).ok) quote = quote.replace(PAYMENT_APP_RE, "[payment app]");
  return checkOutgoing(quote, { role: "PM" }).ok ? quote : null;
};

/** The POLICY_BREACH decision (Rules, Who handles each event: "Someone tries to pay or talk outside Catalance"). */
export const policyBreachEscalation = ({ projectTitle, message, role, kinds = [], how = "rules", warned = true }) => {
  const title = String(projectTitle || "").trim() || "this project";
  const who = roleWord(role);
  const other = otherWord(role);
  const quote = breachQuote(message?.content);
  const words = breachWords(kinds, role);
  const onlyReported = kinds.length > 0 && kinds.every((kind) => kind === BREACH_KIND.REPORTED);
  const said = quote ? `: "${quote}"` : " (the message is in the project chat)";
  const base = { type: POLICY_BREACH_TYPE, eventKey: EVENT.POLICY_BREACH, dedupeKey: `policy-breach:${role}:${message?.id || "message"}`, sourceMessageId: message?.id || null };
  if (onlyReported) {
    return {
      ...base,
      title: `The ${who} says the ${other} tried to take payment or contact outside Catalance on ${title}`,
      whatHappened: `The ${who} ${words}${said}.`,
      triedSoFar: `${warned ? `Told the ${who} in the project chat that payments and talks stay on Catalance (Messages, Pay or talk outside Catalance). ` : ""}The AI did not treat it as a money question.`,
      decisionNeeded: `Please check this with the ${other} today. Payments and contact stay on Catalance.`,
    };
  }
  return {
    ...base,
    title: `The ${who} tried to take payment or contact outside Catalance on ${title}`,
    whatHappened: `The ${who} ${words}${said}.${how === "reader" ? " The AI read it this way; please check the words." : ""}`,
    triedSoFar: `${warned ? `Warned the ${who} in the project chat (Messages, Pay or talk outside Catalance). ` : ""}The AI did not treat it as a money question and shared no contact details with the ${other}.`,
    decisionNeeded:
      role === SENDER_ROLE.CLIENT
        ? "Please check with the client today. Payments go only through Catalance, and the client keeps talking to the expert here."
        : "Please talk to the expert today. Payments and contact stay on Catalance; if it happens again, think about changing the expert.",
  };
};

// ------------------------------------------------------------------ the warning (fixed texts)

// Built-in Hindi and Hinglish versions (used when Rules say "each person's language", the person writes that
// way and the team did not reword the text in Messages). No {label}/{project}: those are English words.
const LOCAL = Object.freeze({
  "policy.warn_expert": {
    hinglish:
      "Hi {name}, ek reminder: is project ke saare payments Catalance ke through hi hote hain, aur saari baat isi chat mein hoti hai. Please client se seedha payment ya Catalance ke bahar contact na maangein, aur phone number ya koi aur contact detail share na karein. Isse aap dono safe rehte hain. Hamari team ko is message ke baare mein bata diya gaya hai.",
    hi: "नमस्ते {name}, एक रिमाइंडर: इस प्रोजेक्ट के सारे पेमेंट Catalance के ज़रिए ही होते हैं, और सारी बात इसी चैट में होती है। कृपया क्लाइंट से सीधे पेमेंट या Catalance के बाहर संपर्क न माँगें, और फ़ोन नंबर या कोई और संपर्क जानकारी साझा न करें। इससे आप दोनों सुरक्षित रहते हैं। हमारी टीम को इस संदेश के बारे में बता दिया गया है।",
  },
  "policy.warn_client": {
    hinglish:
      "Hi {name}, aapki safety ke liye is project ke saare payments aur baatein Catalance par hi rakhein. Payment sirf Catalance ke bheje gaye payment links se karein, aur baat yahin chat mein karein. Please is chat mein phone number ya koi aur contact detail share na karein. Isse aapka payment aur kaam dono safe rehte hain.",
    hi: "नमस्ते {name}, आपकी सुरक्षा के लिए इस प्रोजेक्ट के सारे पेमेंट और बातचीत Catalance पर ही रखें। पेमेंट सिर्फ़ Catalance के भेजे गए पेमेंट लिंक से करें, और बात यहीं चैट में करें। कृपया इस चैट में फ़ोन नंबर या कोई और संपर्क जानकारी साझा न करें। इससे आपका पेमेंट और काम दोनों सुरक्षित रहते हैं।",
  },
});

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const firstName = (person) => clean(person?.fullName || person?.name || "").split(" ")[0] || "there";
const theProject = (project) => {
  const title = clean(project?.title) || "project";
  return /^(the|my|our|your|a|an)\s/i.test(title) ? title : `the ${title}`;
};
const fill = (text, vars) => String(text).replace(/\{([a-z]+)\}/gi, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));

/**
 * The warning for the writer → composed { subject, body, language }. `label` is how the project is named to
 * the client ("your website"); `t` the run's texts (ctx.t), else the built-in catalog with the team's wording.
 */
export const policyWarning = ({ role, person = null, project = null, label = "your project", brain = null, language = "en", t = null } = {}) => {
  const key = role === SENDER_ROLE.CLIENT ? "policy.warn_client" : "policy.warn_expert";
  const vars = { name: firstName(person), project: theProject(project), label };
  const local = LOCAL[key]?.[language];
  if (local && !hasOverride(brain?.messages, key)) return { subject: null, body: fill(local, vars), language };
  const texts = typeof t === "function" ? t : createAiPmTexts(brain?.messages || {});
  return { subject: null, body: texts(key, vars), language: "en" };
};

// ------------------------------------------------------------------ the factory

/**
 * deps (engine.js): prisma, sendMessage, raiseEscalation, logChange, languageFor, labelFor ((ctx) → "your
 * website"), logger.
 */
export const createPolicyBreaches = ({ prisma, sendMessage, raiseEscalation, logChange = () => {}, languageFor = () => "en", labelFor = () => "your project", logger = console } = {}) => {
  const enabled = (ctx) => ctx?.rules?.policyBreachCheck !== false;

  /** The breach in this message (rules first, the reader's AI second) → { kinds, how, cue } or null. */
  const detect = (ctx, message, tag = null) => {
    const role = message?.senderRole;
    if (!enabled(ctx) || (role !== SENDER_ROLE.CLIENT && role !== SENDER_ROLE.FREELANCER)) return null;
    const found = detectPolicyBreach(message.content, { contactKinds: message.contactKinds, role });
    if (found.breach) return { kinds: found.kinds, how: "rules", cue: found.cue };
    const read = tag?.policyBreach;
    if (read && typeof read === "object") return { kinds: [BREACH_KIND.READER], how: "reader", cue: null };
    return null;
  };

  const openBreachOf = async (ctx, role) => {
    try {
      const rows = await prisma.aiPmEscalation.findMany({ where: { aiProjectId: ctx.aiProject.id, type: POLICY_BREACH_TYPE, status: ESCALATION_STATUS.OPEN } });
      return (rows || []).find((row) => String(row.dedupeKey || "").startsWith(`policy-breach:${role}:`)) || null;
    } catch {
      return null;
    }
  };

  const warn = async (ctx, message, role) => {
    if (ctx.silent) return { skipped: "takeover" }; // a person runs the project now
    const last = ctx.settings.policyWarnedAt?.[role];
    const gap = (Number(ctx.rules?.holdingReplyGapMinutes) || 60) * 60 * 1000;
    if (last && ctx.now - new Date(last) < gap) return { skipped: "warned_recently" };
    const person = role === SENDER_ROLE.CLIENT ? ctx.client : ctx.freelancer;
    const toUserId = person?.id || message.senderId || null;
    const composed = policyWarning({ role, person, project: ctx.project, label: labelFor(ctx), brain: ctx.brain, language: languageFor(ctx, role), t: ctx.t });
    const result = await sendMessage(ctx, { kind: OUTBOX_KIND.POLICY_WARNING, toRole: role, toUserId, composed, dedupeKey: `policy-warn:${message.id}`, channels: [CHANNEL.CHAT] });
    if (result && !result.skipped) ctx.settings.policyWarnedAt = { ...(ctx.settings.policyWarnedAt || {}), [role]: ctx.now.toISOString() };
    return result || {};
  };

  /** Warns the writer and tells the manager. → { row, warned, repeat }. Never throws for the warning. */
  const handle = async (ctx, message, breach) => {
    const role = message.senderRole;
    let warned = null;
    try {
      warned = await warn(ctx, message, role);
    } catch (error) {
      logger.warn?.("[AI PM] could not send the policy warning:", error?.message || error);
    }
    const sent = Boolean(warned) && !warned.skipped && !["BLOCKED", "FAILED", "DISCARDED"].includes(String(warned.status || warned.outbox?.status || ""));
    const open = await openBreachOf(ctx, role);
    if (open) {
      // One open decision per person: a repeat is added to it, without a second alert.
      const quote = breachQuote(message.content, 160);
      const line = `Again on ${shortDateTime(ctx.now)}: ${breachWords(breach.kinds, role)}${quote ? ` ("${quote}")` : ""}.`;
      try {
        await prisma.aiPmEscalation.update({ where: { id: open.id }, data: { whatHappened: `${open.whatHappened || ""} ${line}`.trim().slice(0, 4000) } });
      } catch (error) {
        logger.warn?.("[AI PM] could not add to the policy breach decision:", error?.message || error);
      }
      logChange(ctx, { entity: "message", id: message.id, note: `tried to pay or talk outside Catalance again while the first decision is open (${breach.kinds.join(", ")}): added to it, no second alert`, escalationId: open.id });
      return { row: open, warned: sent, repeat: true };
    }
    const spec = policyBreachEscalation({ projectTitle: ctx.project?.title, message, role, kinds: breach.kinds, how: breach.how, warned: sent });
    const row = await raiseEscalation(ctx, spec);
    logChange(ctx, { entity: "message", id: message.id, note: `policy breach: ${breach.kinds.join(", ")} (${breach.how}); not handled as a money question`, ...(row?.id ? { escalationId: row.id } : {}) });
    return { row, warned: sent, repeat: false };
  };

  return { enabled, detect, handle };
};
