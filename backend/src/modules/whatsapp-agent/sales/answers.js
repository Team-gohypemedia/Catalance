// Part B (AI brain): every fixed text the WhatsApp sales bot sends, in English (spec words), Hindi
// (Devanagari) and Hinglish (Roman Hindi) with the same meaning and no extra promises.
//
//   getAnswer("price_range", "hinglish", { services: "website", low: 5000, high: "₹1 lakh+" })
//   label("recommended", "en", { price: "₹18,000" })  → "Recommended ₹18,000" (always ≤ 20 characters)
//   serviceName("store", "en", { plural: true })      → "online stores"
//
// Vars: money vars (amount, low, high, basic, recommended, total, price) given as numbers or bare digit
// strings ("18,000") are shown as "₹18,000"; other strings are used as given ("₹1 lakh+").
// `service`/`services` may be service keys (or arrays of keys); `business` may be a business key.
// Derived: {a_service} ("a website", "an app", "SEO") and {a_business} ("a cafe", "an event company").
// Arrays become "a, b and c" in the language.
//
// Spec deviations (on purpose, flagged to the lead): About #2 and the first differentiator say
// "freelancers" in the spec; the contract forbids that word (and plain-words.js would turn it into
// "experts", which would invert the meaning), so they say "people" / "anyone" instead.

import { ALL_SERVICES, BUSINESSES, SERVICE_KEYS, BUSINESS_KEYS } from "./constants.js";
import { DEFAULT_PAYMENT_PLAN, describePaymentPlan, planOrDefault } from "../../projects/service-payment-plan.js";

export const MAX_BUTTON_TITLE = 20;
export const MAX_ROW_TITLE = 24;

// ---------------------------------------------------------------- service / business names

// [one, many, with article] per language.
const SERVICE_FORMS = {
  website: { en: ["website", "websites", "a website"], hi: ["वेबसाइट", "वेबसाइट", "वेबसाइट"], hinglish: ["website", "websites", "website"] },
  store: { en: ["online store", "online stores", "an online store"], hi: ["ऑनलाइन स्टोर", "ऑनलाइन स्टोर", "ऑनलाइन स्टोर"], hinglish: ["online store", "online stores", "online store"] },
  app: { en: ["app", "apps", "an app"], hi: ["ऐप", "ऐप", "ऐप"], hinglish: ["app", "apps", "app"] },
  seo: { en: ["SEO", "SEO plans", "SEO"], hi: ["SEO", "SEO प्लान", "SEO"], hinglish: ["SEO", "SEO plans", "SEO"] },
  social: { en: ["social media", "social media plans", "social media help"], hi: ["सोशल मीडिया", "सोशल मीडिया प्लान", "सोशल मीडिया"], hinglish: ["social media", "social media plans", "social media"] },
  ads: { en: ["ads", "ad plans", "ads"], hi: ["विज्ञापन (ads)", "विज्ञापन प्लान", "विज्ञापन (ads)"], hinglish: ["ads", "ads plans", "ads"] },
  logo: { en: ["logo", "logos", "a logo"], hi: ["लोगो", "लोगो", "लोगो"], hinglish: ["logo", "logos", "logo"] },
  fix: { en: ["website fix", "website fixes", "a website fix"], hi: ["वेबसाइट फ़िक्स", "वेबसाइट फ़िक्स", "वेबसाइट फ़िक्स"], hinglish: ["website fix", "website fixes", "website fix"] },
  chatbot: { en: ["chatbot", "chatbots", "a chatbot"], hi: ["चैटबॉट", "चैटबॉट", "चैटबॉट"], hinglish: ["chatbot", "chatbots", "chatbot"] },
  ai_automation: { en: ["AI automation", "AI automation projects", "AI automation"], hi: ["AI ऑटोमेशन", "AI ऑटोमेशन", "AI ऑटोमेशन"], hinglish: ["AI automation", "AI automation projects", "AI automation"] },
  creative_design: { en: ["design work", "design projects", "design work"], hi: ["डिज़ाइन का काम", "डिज़ाइन का काम", "डिज़ाइन का काम"], hinglish: ["design work", "design projects", "design work"] },
  software: { en: ["software", "software projects", "custom software"], hi: ["सॉफ़्टवेयर", "सॉफ़्टवेयर", "सॉफ़्टवेयर"], hinglish: ["software", "software projects", "software"] },
  lead_generation: { en: ["lead generation", "lead generation plans", "lead generation"], hi: ["लीड जनरेशन", "लीड जनरेशन प्लान", "लीड जनरेशन"], hinglish: ["lead generation", "lead generation plans", "lead generation"] },
  video: { en: ["video", "videos", "a video"], hi: ["वीडियो", "वीडियो", "वीडियो"], hinglish: ["video", "videos", "video"] },
  cgi_video: { en: ["CGI video", "CGI videos", "a CGI video"], hi: ["CGI वीडियो", "CGI वीडियो", "CGI वीडियो"], hinglish: ["CGI video", "CGI videos", "CGI video"] },
  modeling_3d: { en: ["3D model", "3D models", "a 3D model"], hi: ["3D मॉडल", "3D मॉडल", "3D मॉडल"], hinglish: ["3D model", "3D models", "3D model"] },
  influencer: { en: ["influencer marketing", "influencer campaigns", "influencer marketing"], hi: ["इन्फ़्लुएंसर मार्केटिंग", "इन्फ़्लुएंसर कैंपेन", "इन्फ़्लुएंसर मार्केटिंग"], hinglish: ["influencer marketing", "influencer campaigns", "influencer marketing"] },
  ugc: { en: ["UGC video", "UGC videos", "UGC videos"], hi: ["UGC वीडियो", "UGC वीडियो", "UGC वीडियो"], hinglish: ["UGC video", "UGC videos", "UGC videos"] },
  writing: { en: ["content writing", "writing projects", "content writing"], hi: ["कंटेंट राइटिंग", "कंटेंट राइटिंग", "कंटेंट राइटिंग"], hinglish: ["content writing", "writing projects", "content writing"] },
  customer_support: { en: ["customer support", "customer support plans", "customer support"], hi: ["कस्टमर सपोर्ट", "कस्टमर सपोर्ट", "कस्टमर सपोर्ट"], hinglish: ["customer support", "customer support plans", "customer support"] },
  crm_erp: { en: ["CRM or ERP", "CRM and ERP systems", "a CRM or ERP"], hi: ["CRM या ERP", "CRM और ERP", "CRM या ERP"], hinglish: ["CRM ya ERP", "CRM aur ERP systems", "CRM ya ERP"] },
  voice_agent: { en: ["voice agent", "voice agents", "a voice agent"], hi: ["वॉइस एजेंट", "वॉइस एजेंट", "वॉइस एजेंट"], hinglish: ["voice agent", "voice agents", "voice agent"] },
  other: { en: ["project", "projects", "help"], hi: ["प्रोजेक्ट", "प्रोजेक्ट", "मदद"], hinglish: ["project", "projects", "help"] },
};

const BUSINESS_FORMS = {
  restaurant: { en: "restaurant", hi: "रेस्टोरेंट", hinglish: "restaurant" },
  clothing: { en: "clothing store", hi: "कपड़ों की दुकान", hinglish: "clothing store" },
  clinic: { en: "clinic", hi: "क्लिनिक", hinglish: "clinic" },
  real_estate: { en: "real estate business", hi: "रियल एस्टेट बिज़नेस", hinglish: "real estate business" },
  coaching: { en: "coaching centre", hi: "कोचिंग सेंटर", hinglish: "coaching centre" },
  salon_gym: { en: "salon or gym", hi: "सैलून या जिम", hinglish: "salon ya gym" },
  b2b: { en: "business", hi: "बिज़नेस", hinglish: "business" },
  shop: { en: "shop", hi: "दुकान", hinglish: "shop" },
  services: { en: "business", hi: "बिज़नेस", hinglish: "business" },
  other: { en: "business", hi: "बिज़नेस", hinglish: "business" },
};

const langOf = (language) => (language === "hi" || language === "hinglish" ? language : "en");

const SERVICE_BY_NAME = new Map();
for (const s of ALL_SERVICES) {
  for (const name of [s.key, s.title, s.hi, s.hinglish]) if (name) SERVICE_BY_NAME.set(String(name).toLowerCase(), s.key);
}
for (const [key, forms] of Object.entries(SERVICE_FORMS)) {
  for (const list of Object.values(forms)) for (const name of list) if (!SERVICE_BY_NAME.has(name.toLowerCase())) SERVICE_BY_NAME.set(name.toLowerCase(), key);
}

/** Service key for a key or any of its names ("Online store", "ऐप"), else null. */
export const serviceKeyOf = (value) => SERVICE_BY_NAME.get(String(value ?? "").trim().toLowerCase()) || null;

/** "website" → "website" / "websites" ({ plural }) / "a website" ({ article }), in the language. Unknown values pass through. */
export const serviceName = (serviceKey, language = "en", { plural = false, article = false } = {}) => {
  const key = serviceKeyOf(serviceKey);
  const forms = key && SERVICE_FORMS[key]?.[langOf(language)];
  if (!forms) {
    const raw = String(serviceKey ?? "").trim();
    if (article && langOf(language) === "en" && raw) return `${/^[aeiou]/i.test(raw) ? "an" : "a"} ${raw}`;
    return raw;
  }
  return article ? forms[2] : plural ? forms[1] : forms[0];
};

/** "restaurant" → "restaurant" for sentences ("your restaurant"); { title: true } → the step 2 list title. */
export const businessName = (businessKey, language = "en", { title = false } = {}) => {
  const lang = langOf(language);
  const key = String(businessKey ?? "").trim();
  if (title) {
    const row = BUSINESSES.find((b) => b.key === key);
    if (row) return lang === "hi" ? row.hi : lang === "hinglish" ? row.hinglish : row.title;
  }
  return BUSINESS_FORMS[key]?.[lang] || key;
};

const AND_WORD = { en: "and", hi: "और", hinglish: "aur" };
/** ["a", "b", "c"] → "a, b and c" (aur / और). */
export const joinList = (items, language = "en") => {
  const list = (Array.isArray(items) ? items : [items]).map((x) => String(x ?? "").trim()).filter(Boolean);
  if (list.length <= 1) return list[0] || "";
  return `${list.slice(0, -1).join(", ")} ${AND_WORD[langOf(language)]} ${list[list.length - 1]}`;
};

export const formatMoney = (amount) => {
  const n = Number(amount);
  return Number.isFinite(n) ? `₹${Math.round(n).toLocaleString("en-IN")}` : String(amount ?? "");
};

// ---------------------------------------------------------------- fixed texts

const t = (en, hi, hinglish) => ({ en, hi, hinglish });

// ---------------------------------------------------------------- the payment plan in words
// Built from the plan itself (../../projects/service-payment-plan.js), so the words can never drift
// from what a project charges. The built-in answers use DEFAULT_PAYMENT_PLAN: 20% to start, 40% after
// phase 2, 40% after phase 3 (before the final handover). options-api.js planText uses the same lines
// for the project's or the service's own plan.
const PLAN_LINE = Object.freeze({
  en: (n, words) => (n > 1 ? `Pay in ${n} parts, each + 18% GST: ${words}.` : `Payment: ${words} (+ 18% GST).`),
  hi: (n, words) => (n > 1 ? `भुगतान ${n} हिस्सों में, हर एक + 18% GST: ${words}।` : `भुगतान: ${words} (+ 18% GST)।`),
  hinglish: (n, words) => (n > 1 ? `${n} hisson mein payment, har ek + 18% GST: ${words}.` : `Payment: ${words} (+ 18% GST).`),
});
const SHORT_PART = Object.freeze({
  en: (pct, phase) => (phase ? `${pct}% after phase ${phase}` : `${pct}% to start`),
  hi: (pct, phase) => (phase ? `फेज़ ${phase} के बाद ${pct}%` : `शुरू में ${pct}%`),
  hinglish: (pct, phase) => (phase ? `${pct}% phase ${phase} ke baad` : `${pct}% shuru mein`),
});
const SHORT_GST = Object.freeze({
  en: (n) => (n > 1 ? "(each + 18% GST)" : "(+ 18% GST)"),
  hi: (n) => (n > 1 ? "(हर एक + 18% GST)" : "(+ 18% GST)"),
  hinglish: (n) => (n > 1 ? "(har ek + 18% GST)" : "(+ 18% GST)"),
});
const planLanguage = (language) => (PLAN_LINE[language] ? language : "en");

/**
 * The payment line of a plan ({ parts }; not valid = DEFAULT_PAYMENT_PLAN): "Pay in 3 parts, each + 18%
 * GST: 20% to start, 40% after phase 2 (the first half of the work) is approved and 40% after phase 3,
 * before the final handover."
 */
export const paymentPlanLine = (plan, language = "en") => {
  const lang = planLanguage(language);
  const chosen = planOrDefault(plan);
  return PLAN_LINE[lang](chosen.parts.length, describePaymentPlan(chosen, { language: lang }));
};

/** The plan by phase, where space is tight: "20% to start, 40% after phase 2, 40% after phase 3 (each + 18% GST)". */
export const paymentPlanShortLine = (plan, language = "en") => {
  const lang = planLanguage(language);
  const parts = planOrDefault(plan).parts;
  return `${parts.map((entry) => SHORT_PART[lang](entry.percentage, entry.dueAfterCompletedPhases)).join(", ")} ${SHORT_GST[lang](parts.length)}`;
};

const DEFAULT_PLAN_PARTS = DEFAULT_PAYMENT_PLAN.parts.length;
const DEFAULT_PLAN_LINE = t(
  paymentPlanLine(DEFAULT_PAYMENT_PLAN, "en"),
  paymentPlanLine(DEFAULT_PAYMENT_PLAN, "hi"),
  paymentPlanLine(DEFAULT_PAYMENT_PLAN, "hinglish")
);
const DEFAULT_PLAN_SHORT = t(
  paymentPlanShortLine(DEFAULT_PAYMENT_PLAN, "en"),
  paymentPlanShortLine(DEFAULT_PAYMENT_PLAN, "hi"),
  paymentPlanShortLine(DEFAULT_PAYMENT_PLAN, "hinglish")
);

export const ANSWERS = Object.freeze({
  // ------------------------------------------------ flow
  hello: t(
    "Hi! I'm from Catalance. How can I help you today?",
    "नमस्ते! मैं Catalance से हूँ। बताइए, किस चीज़ में मदद करूँ?",
    "Namaste! Main Catalance se hoon. Bataiye, kis cheez mein madad karun?"
  ),
  hello_service: t(
    "Hi! Looking for {a_service}? What's your business?",
    "नमस्ते! {a_service} चाहिए? आपका बिज़नेस क्या है?",
    "Namaste! Kya aapko {a_service} chahiye? Aapka business kya hai?"
  ),
  more_services_q: t(
    "Here are more of our services. Pick one, or just type what you need.",
    "ये हमारी और सर्विस हैं। एक चुनिए, या बस लिख दीजिए कि क्या चाहिए।",
    "Ye hamari aur services hain. Ek chuniye, ya bas likh dijiye kya chahiye."
  ),
  welcome_back: t(
    "Welcome back! Shall we continue with your {service}?",
    "फिर से स्वागत है! क्या आपके {service} प्रोजेक्ट के साथ आगे बढ़ें?",
    "Welcome back! Aapke {service} project ke saath aage badhein?"
  ),
  business_q: t("Great! What's your business?", "बढ़िया! आपका बिज़नेस क्या है?", "Badhiya! Aapka business kya hai?"),
  business_other_q: t(
    "Sure! What kind of business is it? Just type it in a few words.",
    "ठीक है! आपका बिज़नेस किस चीज़ का है? बस कुछ शब्दों में लिख दीजिए।",
    "Theek hai! Aapka business kis cheez ka hai? Bas 2 to 3 words mein likh dijiye."
  ),
  inspiration_intro: t(
    "Based on what you need, here's some inspiration for your {business}:",
    "आपकी ज़रूरत के हिसाब से, आपके {business} के लिए कुछ inspiration:",
    "Aapke {business} ke liye kuch inspiration:"
  ),
  style_q: t("Which style do you like?", "आपको कौन-सा स्टाइल अच्छा लगा?", "Kaunsa style achha laga?"),
  seo_link_q: t(
    "Please share your website link, so I can suggest the right SEO plan.",
    "अपनी वेबसाइट का लिंक भेज दीजिए, ताकि सही SEO प्लान बताया जा सके।",
    "Apni website ka link share kar dijiye, taaki sahi SEO plan suggest kiya ja sake."
  ),
  budget_reco: t(
    "For what you need, I'd recommend a budget of about {low} to {high}.",
    "आपकी ज़रूरत के हिसाब से, लगभग {low} से {high} का बजट सही रहेगा।",
    "Aapki zaroorat ke hisaab se, lagbhag {low} se {high} ka budget sahi rahega."
  ),
  options: t(
    "2 options for {name}: Basic {basic} ({basicIncludes}) or Recommended {recommended} ({recommendedIncludes}). Plus GST. Ready in about {time}.",
    "{name} के लिए 2 विकल्प: बेसिक {basic} ({basicIncludes}) या सुझाया गया {recommended} ({recommendedIncludes})। साथ में GST। लगभग {time} में तैयार।",
    "{name} ke liye 2 options: Basic {basic} ({basicIncludes}) ya Recommended {recommended} ({recommendedIncludes}). Plus GST. Lagbhag {time} mein ready."
  ),
  options_monthly: t(
    "2 options for {name}: Basic {basic} a month ({basicIncludes}) or Recommended {recommended} a month ({recommendedIncludes}). Plus GST. {time}.",
    "{name} के लिए 2 विकल्प: बेसिक {basic} हर महीने ({basicIncludes}) या सुझाया गया {recommended} हर महीने ({recommendedIncludes})। साथ में GST। {time}।",
    "{name} ke liye 2 options: Basic {basic} har mahine ({basicIncludes}) ya Recommended {recommended} har mahine ({recommendedIncludes}). Plus GST. {time}."
  ),
  options_combo: t(
    "Here's one plan with a price for each part:\n{lines}\nTotal: {total} + GST.",
    "एक ही प्लान में हर हिस्से की कीमत:\n{lines}\nकुल: {total} + GST।",
    "Ek hi plan mein har part ka price:\n{lines}\nTotal: {total} + GST."
  ),
  budget_too_low: t(
    "For {amount}, I'd suggest {scope} at {price}. It keeps the must haves and drops the extras.",
    "{amount} में {scope} सही रहेगा, {price} में। ज़रूरी चीज़ें रहेंगी, बाकी extras हटा देंगे।",
    "{amount} mein {scope} sahi rahega, {price} mein. Zaroori cheezein rahengi, extras hata denge."
  ),
  price_range: t(
    "{services} start at {low} and go up to {high}, depending on features and requirements.",
    "{services} की कीमत {low} से शुरू होकर {high} तक जाती है, फ़ीचर और ज़रूरतों के हिसाब से।",
    "{services} ka price {low} se shuru hokar {high} tak jaata hai, features aur requirements ke hisaab se."
  ),
  price_from: t("{services} start at {low}.", "{services} की कीमत {low} से शुरू होती है।", "{services} ka price {low} se shuru hota hai."),
  price_any: t(
    "It depends on the work: {list}. All prices + GST.",
    "कीमत काम पर निर्भर करती है: {list}। सभी कीमतें + GST।",
    "Price kaam par depend karta hai: {list}. Sabhi prices + GST."
  ),
  name_q: t("Whose name should the proposal be in?", "प्रपोज़ल किसके नाम पर बनाना है?", "Proposal kiske naam par banana hai?"),
  proposal: t(
    "Your proposal is ready: {total} + GST in total. {plan} Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within {hours} hours, you get a full refund.",
    "आपका प्रपोज़ल तैयार है: कुल {total} + GST। {plan} 20% एडवांस देते ही हम आपको आपके बजट और ज़रूरत के हिसाब से टॉप एक्सपर्ट दिखाएँगे। अगर हम {hours} घंटे में एक्सपर्ट असाइन नहीं कर पाए, तो आपको पूरा रिफ़ंड मिलेगा।",
    "Aapka proposal ready hai: total {total} + GST. {plan} 20% advance pay karte hi hum aapko aapke budget aur requirement ke hisaab se top experts dikhayenge. Agar hum {hours} ghante mein expert assign nahi kar paaye, to aapko poora refund milega."
  ),
  pay_button: t("Start for {amount}", "शुरू करें {amount}", "Start for {amount}"),
  paid: t(
    "Payment received, thank you {name}! Now choose the experts you'd like to send your project to.",
    "पेमेंट मिल गया, शुक्रिया {name} जी! अब एक्सपर्ट चुनिए।",
    "Payment mil gaya, shukriya {name} ji! Ab experts chuniye."
  ),
  // No GST invoice exists in Catalance: the lead gets a payment receipt (receipt.js).
  invoice_note: t("Your payment receipt will come to your email.", "पेमेंट की रसीद आपके ईमेल पर आ जाएगी।", "Payment ki receipt aapke email par aa jayegi."),
  experts_intro: t(
    "Here are the experts who fit your project best, with ratings and past work. Send a request to the ones you like, or tap Send to top 3.",
    "ये एक्सपर्ट आपके प्रोजेक्ट के लिए सबसे सही हैं, रेटिंग और पिछले काम के साथ। जो पसंद आएँ उन्हें रिक्वेस्ट भेजिए, या \"टॉप 3 को भेजें\" दबाइए।",
    "Ye experts aapke project ke liye sabse sahi hain, ratings aur past work ke saath. Jo pasand aayein unhe request bhejiye, ya \"Top 3 ko bhejein\" tap kijiye."
  ),
  experts_sent: t(
    "Sent to {count} experts. You'll hear back here within 24 hours, usually much sooner.",
    "{count} एक्सपर्ट को भेज दिया। 24 घंटे के अंदर यहीं जवाब मिलेगा, अक्सर उससे काफ़ी पहले।",
    "{count} experts ko bhej diya. 24 ghante ke andar yahin jawab milega, aksar usse kaafi pehle."
  ),
  accepted_one: t(
    "Good news! {expert} accepted your project and can start {start}. Your project manager will message you today.",
    "अच्छी ख़बर! {expert} ने आपका प्रोजेक्ट स्वीकार कर लिया है, {start} से शुरू। आपके प्रोजेक्ट मैनेजर आज आपको मैसेज करेंगे।",
    "Good news! {expert} ne aapka project accept kar liya, {start} se shuru. Aapke project manager aaj aapko message karenge."
  ),
  accepted_many: t(
    "{count} experts accepted. Pick who you want to work with.",
    "{count} एक्सपर्ट ने स्वीकार किया। चुनिए, आप किसके साथ काम करना चाहेंगे।",
    "{count} experts ne accept kiya. Chuniye, aap kiske saath kaam karna chahenge."
  ),
  still_finding: t(
    "Still finding the best fit, I'll update you by tomorrow.",
    "अभी सबसे सही एक्सपर्ट ढूँढ रहे हैं, कल तक अपडेट देंगे।",
    "Abhi best fit dhoondh rahe hain, kal tak update denge."
  ),
  no_accept_refund: t(
    "Sorry, no expert accepted your project within {hours} hours, so we've started the full refund of your 20%. We're here if you have any questions.",
    "माफ़ कीजिए, {hours} घंटे में किसी एक्सपर्ट ने प्रोजेक्ट स्वीकार नहीं किया, इसलिए आपके 20% का पूरा रिफ़ंड शुरू कर दिया है। कोई सवाल हो तो हम यहीं हैं।",
    "Sorry, {hours} ghante mein kisi expert ne project accept nahi kiya, isliye aapke 20% ka poora refund shuru kar diya hai. Koi sawaal ho to hum yahin hain."
  ),
  pay_failed: t(
    "Looks like the payment didn't go through. Want to try again?",
    "लगता है पेमेंट नहीं हो पाया। दोबारा कोशिश करें?",
    "Lagta hai payment nahi hua. Dobara try karein?"
  ),
  later: t("Sure, message me any time.", "ज़रूर, कभी भी मैसेज कर दीजिए।", "Zaroor, kabhi bhi message kar dijiye."),
  think: t(
    "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
    "ज़रूर, आराम से सोचिए। आपका प्लान सेव है, जब तैयार हों तब मैसेज कर दीजिए।",
    "Zaroor, aaram se sochiye. Aapka plan save hai, jab ready hon tab message kar dijiye."
  ),
  busy_q: t("No problem! When should I remind you?", "कोई बात नहीं! कब याद दिलाऊँ?", "Koi baat nahi! Kab yaad dilaun?"),
  reminder: t(
    "Hi! Just a reminder, your {service} project is right here. Shall we continue?",
    "नमस्ते! बस याद दिलाना था, आपका {service} प्रोजेक्ट यहीं है। आगे बढ़ें?",
    "Namaste! Bas yaad dilana tha, aapka {service} project yahin hai. Aage badhein?"
  ),
  followup_1: t(
    "Hi! Your {service} plan is ready. Shall we start your project? Tap below to continue.",
    "नमस्ते! आपका {service} प्लान तैयार है। क्या आपका प्रोजेक्ट शुरू करें? आगे बढ़ने के लिए नीचे टैप करें।",
    "Namaste! Aapka {service} plan ready hai. Kya aapka project shuru karein? Aage badhne ke liye neeche tap kijiye."
  ),
  followup_2: t(
    "Hi! Just checking in about your {service}. Your plan is saved, and we can start your project whenever you're ready.",
    "नमस्ते! आपके {service} के बारे में पूछना था। आपका प्लान सेव है, जब आप तैयार हों तब प्रोजेक्ट शुरू कर देते हैं।",
    "Namaste! Aapke {service} ke baare mein poochna tha. Aapka plan save hai, jab aap ready hon tab project shuru kar dete hain."
  ),
  talk_reply: t(
    "Sure! Tap below to chat with our team. Your details are already typed in.",
    "ज़रूर! नीचे टैप करके हमारी टीम से बात कीजिए। आपकी डिटेल पहले से लिखी हुई है।",
    "Zaroor! Neeche tap karke hamari team se baat kijiye. Aapki details pehle se likhi hui hain."
  ),
  after_hours: t("Our team replies after 9am.", "हमारी टीम सुबह 9 बजे के बाद जवाब देगी।", "Hamari team subah 9 baje ke baad reply karegi."),
  talk_prefill: t(
    "Hi, my Catalance proposal {id}: {business} {service}, {amount}. I'd like to talk to a person.",
    "नमस्ते, मेरा Catalance प्रपोज़ल {id}: {business} {service}, {amount}। मुझे किसी इंसान से बात करनी है।",
    "Hi, mera Catalance proposal {id}: {business} {service}, {amount}. Mujhe kisi insaan se baat karni hai."
  ),
  // Talk to a human before there is a plan (nothing to name yet).
  talk_prefill_bare: t(
    "Hi, I'd like to talk to a person at Catalance.",
    "नमस्ते, मुझे Catalance में किसी इंसान से बात करनी है।",
    "Hi, mujhe Catalance mein kisi insaan se baat karni hai."
  ),
  addon: t(
    "Many businesses also add {service} from {price}. Want me to add it?",
    "कई बिज़नेस साथ में {service} भी लेते हैं, {price} से शुरू। जोड़ दूँ?",
    "Kai businesses saath mein {service} bhi lete hain, {price} se shuru. Add kar doon?"
  ),
  smaller_scope: t(
    "Sure, we can keep the must haves and drop the extras. For {amount} you'd get {scope}.",
    "बिल्कुल, ज़रूरी चीज़ें रखकर extras हटा सकते हैं। {amount} में आपको {scope} मिलेगा।",
    "Bilkul, zaroori cheezein rakh kar extras hata sakte hain. {amount} mein aapko {scope} milega."
  ),
  fast_delivery: t(
    "For good quality {a_service} needs about {time}. A simpler version can be faster.",
    "अच्छी क्वालिटी के लिए {service} में लगभग {time} लगते हैं। आसान वर्ज़न जल्दी बन सकता है।",
    "Achhi quality ke liye {service} mein lagbhag {time} lagte hain. Simple version jaldi ban sakta hai."
  ),
  continue_q: t(
    "Shall we continue with your {service}?",
    "क्या आपके {service} प्रोजेक्ट के साथ आगे बढ़ें?",
    "Aapke {service} project ke saath aage badhein?"
  ),
  freelancer: t(
    "Welcome! You can join as an expert here: {link}",
    "स्वागत है! आप यहाँ एक्सपर्ट के रूप में जुड़ सकते हैं: {link}",
    "Welcome! Aap yahan expert ke roop mein join kar sakte hain: {link}"
  ),
  proposal_link: t(
    "Here's your proposal: {link}. You can also download it as a PDF from there. I'm here if you have any questions.",
    "यह रहा आपका प्रपोज़ल: {link}\nवहाँ से आप इसे PDF में भी डाउनलोड कर सकते हैं। कोई सवाल हो तो मैं यहीं हूँ।",
    "Ye raha aapka proposal: {link}\nWahan se aap ise PDF mein bhi download kar sakte hain. Koi sawaal ho to main yahin hoon."
  ),
  partner: t(
    "Of course. Here's the proposal link to share with them: {link}. Happy to answer their questions too.",
    "ज़रूर। उनके साथ शेयर करने के लिए प्रपोज़ल लिंक: {link}\nउनके सवालों के जवाब देने में भी खुशी होगी।",
    "Zaroor. Unke saath share karne ke liye proposal link: {link}\nUnke sawaalon ke jawab dene mein bhi khushi hogi."
  ),
  voice_note: t(
    "Sorry, I can't listen to voice notes here. Could you type it in a few words?",
    "माफ़ कीजिए, यहाँ वॉइस नोट सुनना संभव नहीं है। क्या आप कुछ शब्दों में लिख देंगे?",
    "Sorry, yahan voice note sunna possible nahi hai. Kya aap 2 to 3 words mein type kar denge?"
  ),
  // A prefix to the re-asked question, so it must not be a question itself (one question per message).
  not_understood: t(
    "Sorry, I didn't get that. You can say it in a few words, or tap an option.",
    "माफ़ कीजिए, समझ नहीं आया। आप थोड़े शब्दों में बता सकते हैं, या कोई विकल्प चुन सकते हैं।",
    "Sorry, samajh nahi aaya. Aap thode words mein bata sakte hain, ya koi option tap kar sakte hain."
  ),
  ask_expert: t(
    "Good question! Our team can answer that best. Tap below to talk to them.",
    "अच्छा सवाल है! इसका सही जवाब हमारी टीम देगी। नीचे टैप करके बात कीजिए।",
    "Achha sawaal hai! Iska sahi jawab hamari team degi. Neeche tap karke baat kijiye."
  ),

  // ------------------------------------------------ payment plan, refund, changes (the same words in both engines: options-api.js)
  // Built from DEFAULT_PAYMENT_PLAN (see paymentPlanLine above): 20% to start, 40% after phase 2, 40% after phase 3.
  payment_plan: DEFAULT_PLAN_LINE,
  payment_plan_short: DEFAULT_PLAN_SHORT,
  // The business doc's words: the only refund the bot promises (the website Refund Policy covers the rest).
  refund_48h: t(
    "Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within {hours} hours, you get a full refund.",
    "20% एडवांस देते ही हम आपको आपके बजट और ज़रूरत के हिसाब से टॉप एक्सपर्ट दिखाएँगे। अगर हम {hours} घंटे में एक्सपर्ट असाइन नहीं कर पाए, तो आपको पूरा रिफ़ंड मिलेगा।",
    "20% advance pay karte hi hum aapko aapke budget aur requirement ke hisaab se top experts dikhayenge. Agar hum {hours} ghante mein expert assign nahi kar paaye, to aapko poora refund milega."
  ),
  // Round 4 (C2): changes have no limit by default (AI PM Control → Rules → "Change rounds included in
  // each part": No limit), so the built-in texts carry no number. {rounds} stays available for a team
  // text (change-rounds.js; "unlimited" with no limit).
  change_rounds: t("Free changes in each phase until you approve it", "हर फेज़ में मंज़ूरी तक मुफ़्त बदलाव", "Har phase mein approve karne tak free changes"),
  change_rounds_free: t(
    "Free changes in each phase until you approve it.",
    "हर फेज़ में बदलाव मुफ़्त, जब तक आप मंज़ूर न करें।",
    "Har phase mein changes free, jab tak aap approve na karein."
  ),
  pm_updates: t(
    "Your own project manager keeps the work on track and sends you daily updates.",
    "आपका अपना प्रोजेक्ट मैनेजर काम को सही रास्ते पर रखता है और आपको रोज़ अपडेट भेजता है।",
    "Aapka apna project manager kaam ko track par rakhta hai aur aapko roz updates bhejta hai."
  ),
  receipt_note: t(
    "You get a payment receipt for every payment.",
    "हर पेमेंट की रसीद आपको मिलती है।",
    "Har payment ki receipt aapko milti hai."
  ),

  // ------------------------------------------------ About Catalance (3 messages) and differentiators
  about: t(
    [
      "Catalance is a platform where businesses get their website, app, marketing and design work done by experts, with a project manager who handles everything.",
      "We started it because many small businesses lose money to people and agencies who don't deliver. So everything here is transparent: you see the price up front, pay in 3 parts, and only move ahead when you're happy.",
      "It's safe for both sides: you pay Catalance, not a stranger, and the expert is paid for each approved stage. Nobody gets cheated, not you and not the expert.",
    ],
    [
      "Catalance एक प्लेटफ़ॉर्म है जहाँ बिज़नेस अपनी वेबसाइट, ऐप, मार्केटिंग और डिज़ाइन का काम एक्सपर्ट से करवाते हैं, और एक प्रोजेक्ट मैनेजर सब कुछ संभालता है।",
      "हमने इसे इसलिए शुरू किया क्योंकि कई छोटे बिज़नेस ऐसे लोगों और एजेंसियों की वजह से पैसा गँवाते हैं जो काम पूरा नहीं करते। इसलिए यहाँ सब कुछ साफ़ है: कीमत पहले से दिखती है, पेमेंट 3 हिस्सों में होता है, और आप तभी आगे बढ़ते हैं जब आप खुश हों।",
      "यह दोनों तरफ़ के लिए सुरक्षित है: आप Catalance को पेमेंट करते हैं, किसी अजनबी को नहीं, और एक्सपर्ट को हर मंज़ूर हुए स्टेज का पैसा मिलता है। किसी के साथ धोखा नहीं होता, न आपके साथ, न एक्सपर्ट के साथ।",
    ],
    [
      "Catalance ek platform hai jahan businesses apni website, app, marketing aur design ka kaam experts se karwate hain, aur ek project manager sab kuch sambhalta hai.",
      "Humne ise isliye shuru kiya kyunki kai chhote businesses aise logon aur agencies ki wajah se paisa gawa dete hain jo kaam deliver nahi karte. Isliye yahan sab kuch transparent hai: price pehle se dikhta hai, payment 3 parts mein hota hai, aur aap tabhi aage badhte hain jab aap khush hon.",
      "Ye dono taraf ke liye safe hai: aap Catalance ko pay karte hain, kisi anjaan ko nahi, aur expert ko har approved stage ka payment milta hai. Kisi ke saath dhokha nahi hota, na aapke saath, na expert ke saath.",
    ]
  ),
  differentiators: t(
    [
      "A project manager on every project, so you never have to chase anyone.",
      "Price agreed before you pay; no surprise charges.",
      `Pay in ${DEFAULT_PLAN_PARTS} parts: ${DEFAULT_PLAN_SHORT.en}.`,
      "If we can't assign an expert within {hours} hours of your 20% advance, you get a full refund.",
      "You choose your expert after seeing their rating and past work.",
      "A payment receipt for every payment, from a registered company{office_in}.",
    ],
    [
      "हर प्रोजेक्ट पर एक प्रोजेक्ट मैनेजर, ताकि आपको किसी के पीछे भागना न पड़े।",
      "पेमेंट से पहले कीमत तय; कोई अचानक चार्ज नहीं।",
      `पेमेंट ${DEFAULT_PLAN_PARTS} हिस्सों में: ${DEFAULT_PLAN_SHORT.hi}।`,
      "अगर आपके 20% एडवांस के {hours} घंटे में हम एक्सपर्ट असाइन नहीं कर पाए, तो आपको पूरा रिफ़ंड मिलेगा।",
      "रेटिंग और पिछला काम देखकर आप खुद अपना एक्सपर्ट चुनते हैं।",
      "हर पेमेंट की रसीद, {office_of}एक रजिस्टर्ड कंपनी से।",
    ],
    [
      "Har project par ek project manager, taaki aapko kisi ke peeche bhaagna na pade.",
      "Payment se pehle price tay; koi surprise charge nahi.",
      `Payment ${DEFAULT_PLAN_PARTS} parts mein: ${DEFAULT_PLAN_SHORT.hinglish}.`,
      "Agar aapke 20% advance ke {hours} ghante mein hum expert assign nahi kar paaye, to aapko poora refund milega.",
      "Rating aur past work dekh kar aap khud apna expert chunte hain.",
      "Har payment ki receipt, {office_of}ek registered company se.",
    ]
  ),

  // ------------------------------------------------ fixed answers (same words every time)
  // {link} = the website's Refund Policy page (options-api.js refundPolicyUrl; DEFAULT_VARS has the live site).
  "fixed.refund": t(
    "If we can't assign an expert within {hours} hours of your 20% advance, you get a full refund. For anything else, our Refund Policy applies: {link}",
    "अगर आपके 20% एडवांस के {hours} घंटे में हम एक्सपर्ट असाइन नहीं कर पाए, तो आपको पूरा रिफ़ंड मिलेगा। बाकी सब के लिए हमारी Refund Policy लागू होती है: {link}",
    "Agar aapke 20% advance ke {hours} ghante mein hum expert assign nahi kar paaye, to aapko poora refund milega. Baaki sab ke liye hamari Refund Policy lagu hoti hai: {link}"
  ),
  "fixed.gst": t(
    "Yes, prices are + 18% GST. You get a payment receipt for every payment.",
    "हाँ, कीमतें + 18% GST हैं। हर पेमेंट की रसीद आपको मिलती है।",
    "Haan, prices + 18% GST hain. Har payment ki receipt aapko milti hai."
  ),
  "fixed.who": t(
    "Catalance is a registered company{office}.",
    "Catalance एक रजिस्टर्ड कंपनी है{office}।",
    "Catalance ek registered company hai{office}."
  ),
  "fixed.login": t(
    "No signup needed. This WhatsApp number is your Catalance account.",
    "साइनअप की ज़रूरत नहीं। यही WhatsApp नंबर आपका Catalance अकाउंट है।",
    "Signup ki zaroorat nahi. Yahi WhatsApp number aapka Catalance account hai."
  ),
  "fixed.hours": t(
    "Our team is available Mon to Sat, 9am to 9pm.",
    "हमारी टीम सोमवार से शनिवार, सुबह 9 से रात 9 बजे तक उपलब्ध है।",
    "Hamari team Mon se Sat, subah 9 se raat 9 baje tak available hai."
  ),
  "fixed.no_expert": t(
    "If no expert accepts within {hours} hours, your 20% is refunded in full.",
    "अगर {hours} घंटे में कोई एक्सपर्ट स्वीकार नहीं करता, तो आपका 20% पूरा वापस कर दिया जाएगा।",
    "Agar {hours} ghante mein koi expert accept nahi karta, to aapka 20% poora refund ho jayega."
  ),

  // ------------------------------------------------ tricky questions (spec words, then back to the step)
  "trust.scam": t(
    "Fair question. You pay a registered company, not a stranger, and only 20% to start. If we can't assign an expert within {hours} hours, you get a full refund. You get a payment receipt for every payment.",
    "सही सवाल है। आप एक रजिस्टर्ड कंपनी को पेमेंट करते हैं, किसी अजनबी को नहीं, और शुरू में सिर्फ़ 20%। अगर हम {hours} घंटे में एक्सपर्ट असाइन नहीं कर पाए, तो आपको पूरा रिफ़ंड मिलेगा। हर पेमेंट की रसीद आपको मिलती है।",
    "Sahi sawaal hai. Aap ek registered company ko pay karte hain, kisi anjaan ko nahi, aur shuru mein sirf 20%. Agar hum {hours} ghante mein expert assign nahi kar paaye, to aapko poora refund milega. Har payment ki receipt aapko milti hai."
  ),
  "trust.pay_before": t(
    "Only 20%, so the expert can start. {plan}",
    "सिर्फ़ 20%, ताकि एक्सपर्ट काम शुरू कर सके। {plan}",
    "Sirf 20%, taaki expert kaam shuru kar sake. {plan}"
  ),
  "trust.pay_after": t(
    "We split it so neither side takes a risk: 20% to start, the rest as you see the work.",
    "हम पेमेंट बाँट देते हैं ताकि किसी तरफ़ जोखिम न हो: 20% शुरू में, बाकी काम देखते हुए।",
    "Hum payment baant dete hain taaki kisi taraf risk na ho: 20% shuru mein, baaki kaam dekhte hue."
  ),
  "trust.cash_emi": t(
    "Payments are by UPI, card or net banking. The 3 part payment works like an easy plan, so you never pay a big amount at once.",
    "पेमेंट UPI, कार्ड या नेट बैंकिंग से होता है। 3 हिस्सों वाला पेमेंट एक आसान प्लान जैसा है, एक साथ बड़ी रकम कभी नहीं देनी पड़ती।",
    "Payment UPI, card ya net banking se hota hai. 3 parts wala payment ek easy plan jaisa hai, ek saath badi rakam kabhi nahi deni padti."
  ),
  "trust.expert_disappears": t(
    "That's exactly why you have a project manager. Making sure the work is delivered on time is their job, not yours.",
    "इसीलिए आपके साथ एक प्रोजेक्ट मैनेजर होता है। काम समय पर पूरा हो, यह उनकी ज़िम्मेदारी है, आपकी नहीं।",
    "Isi liye aapke saath ek project manager hota hai. Kaam time par deliver ho, ye unki zimmedari hai, aapki nahi."
  ),
  "trust.direct_deal": t(
    "All work stays on Catalance so your payment and the work are both protected. You can chat with your expert and project manager any time.",
    "सारा काम Catalance पर ही रहता है ताकि आपका पेमेंट और काम दोनों सुरक्षित रहें। आप अपने एक्सपर्ट और प्रोजेक्ट मैनेजर से कभी भी चैट कर सकते हैं।",
    "Saara kaam Catalance par hi rehta hai taaki aapka payment aur kaam dono safe rahein. Aap apne expert aur project manager se kabhi bhi chat kar sakte hain."
  ),
  "trust.cheaper_elsewhere": t(
    "They can be. Here you get an agreed price, a project manager and payment in parts, and if we can't assign an expert within {hours} hours you get a full refund, so your money is safe.",
    "हो सकते हैं। यहाँ आपको पहले से तय कीमत, प्रोजेक्ट मैनेजर और हिस्सों में पेमेंट मिलता है, और अगर हम {hours} घंटे में एक्सपर्ट असाइन नहीं कर पाए तो पूरा रिफ़ंड, इसलिए आपका पैसा सुरक्षित है।",
    "Ho sakte hain. Yahan aapko pehle se tay price, project manager aur parts mein payment milta hai, aur agar hum {hours} ghante mein expert assign nahi kar paaye to poora refund, isliye aapka paisa safe hai."
  ),
  "trust.cheaper": t(
    "Sure, we can keep the must haves and drop the extras. For {amount} you'd get {scope}.",
    "बिल्कुल, ज़रूरी चीज़ें रखकर extras हटा सकते हैं। {amount} में आपको {scope} मिलेगा।",
    "Bilkul, zaroori cheezein rakh kar extras hata sakte hain. {amount} mein aapko {scope} milega."
  ),
  "trust.cheaper_short": t(
    "Sure, we can keep the must haves and drop the extras.",
    "बिल्कुल, ज़रूरी चीज़ें रखकर extras हटा सकते हैं।",
    "Bilkul, zaroori cheezein rakh kar extras hata sakte hain."
  ),
  "trust.past_work": t(
    "Every expert's profile shows their past work and ratings, and you choose who you like.",
    "हर एक्सपर्ट की प्रोफ़ाइल में उनका पिछला काम और रेटिंग दिखती है, और आप खुद चुनते हैं।",
    "Har expert ki profile mein unka past work aur ratings dikhte hain, aur aap khud chunte hain."
  ),
  "trust.ownership": t(
    "You do. After the final payment, the website, files and logins are handed over to you.",
    "आपका। आख़िरी पेमेंट के बाद वेबसाइट, फ़ाइलें और लॉगिन आपको सौंप दिए जाते हैं।",
    "Aapka. Final payment ke baad website, files aur logins aapko de diye jaate hain."
  ),
  "trust.domain_hosting": t(
    "They are usually separate. Your proposal shows the exact cost, with no hidden charges.",
    "ये आमतौर पर अलग होते हैं। आपके प्रपोज़ल में सही कीमत दिखती है, कोई छिपा हुआ चार्ज नहीं।",
    "Ye aam taur par alag hote hain. Aapke proposal mein exact cost dikhti hai, koi hidden charge nahi."
  ),
  "trust.changes": t(
    "Free changes in each phase until you approve it, and 7 days of free bug fixes after launch.",
    "हर फेज़ में मंज़ूरी तक मुफ़्त बदलाव, और लॉन्च के बाद 7 दिन तक मुफ़्त bug fixes।",
    "Har phase mein approve karne tak free changes, aur launch ke baad 7 din tak free bug fixes."
  ),
  "trust.deadline": t(
    "Your project manager tracks every date and updates you here on WhatsApp.",
    "आपके प्रोजेक्ट मैनेजर हर तारीख़ पर नज़र रखते हैं और आपको यहीं WhatsApp पर अपडेट देते हैं।",
    "Aapke project manager har date track karte hain aur aapko yahin WhatsApp par update dete hain."
  ),
  "trust.fast": t(
    "For good quality {a_service} needs about {time}. A simpler version can be faster.",
    "अच्छी क्वालिटी के लिए {service} में लगभग {time} लगते हैं। आसान वर्ज़न जल्दी बन सकता है।",
    "Achhi quality ke liye {service} mein lagbhag {time} lagte hain. Simple version jaldi ban sakta hai."
  ),
  "trust.privacy": t(
    "No. Your proposal and details are private and only seen by the experts you choose.",
    "नहीं। आपका प्रपोज़ल और डिटेल प्राइवेट हैं, सिर्फ़ वही एक्सपर्ट देखते हैं जिन्हें आप चुनते हैं।",
    "Nahi. Aapka proposal aur details private hain, sirf wahi experts dekhte hain jinhe aap chunte hain."
  ),
  "trust.location": t(
    "Catalance is a registered company{office}. Most work is done online, and you can talk to our team any time.",
    "Catalance एक रजिस्टर्ड कंपनी है{office}। ज़्यादातर काम ऑनलाइन होता है, और आप कभी भी हमारी टीम से बात कर सकते हैं।",
    "Catalance ek registered company hai{office}. Zyada tar kaam online hota hai, aur aap kabhi bhi hamari team se baat kar sakte hain."
  ),
  "trust.bot": t(
    "I'm Catalance's assistant. If you'd like to talk to a person, it's one tap away.",
    "मैं Catalance का असिस्टेंट हूँ। किसी इंसान से बात करनी हो, तो बस एक टैप दूर है।",
    "Main Catalance ka assistant hoon. Kisi insaan se baat karni ho to bas ek tap door hai."
  ),
  "trust.improve_site": t(
    "Yes. A redesign usually costs {low} to {high} depending on how much changes. Share the link and I'll suggest the best option.",
    "हाँ। रीडिज़ाइन आमतौर पर {low} से {high} तक का होता है, कितना बदलना है उसके हिसाब से। लिंक भेजिए, हम सबसे सही विकल्प बताएँगे।",
    "Haan. Redesign aam taur par {low} se {high} tak ka hota hai, kitna badalna hai us hisaab se. Link bhejiye, sabse sahi option suggest kar denge."
  ),
  "trust.multi_service": t(
    "We can do all of it together. I'll make one plan with a price for each part and the total.",
    "हम यह सब एक साथ कर सकते हैं। एक ही प्लान बनेगा, हर हिस्से की कीमत और कुल रकम के साथ।",
    "Hum ye sab ek saath kar sakte hain. Ek hi plan banega, har part ka price aur total ke saath."
  ),
  "trust.freelancer": t(
    "Welcome! You can join as an expert here: {link}",
    "स्वागत है! आप यहाँ एक्सपर्ट के रूप में जुड़ सकते हैं: {link}",
    "Welcome! Aap yahan expert ke roop mein join kar sakte hain: {link}"
  ),
  "trust.think": t(
    "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
    "ज़रूर, आराम से सोचिए। आपका प्लान सेव है, जब तैयार हों तब मैसेज कर दीजिए।",
    "Zaroor, aaram se sochiye. Aapka plan save hai, jab ready hon tab message kar dijiye."
  ),
  "trust.experts_before_pay": t(
    "You'll see full profiles with ratings and past work right after the 20%, and you choose.",
    "20% के तुरंत बाद आपको रेटिंग और पिछले काम के साथ पूरी प्रोफ़ाइल दिखेंगी, और आप खुद चुनेंगे।",
    "20% ke turant baad aapko ratings aur past work ke saath poori profiles dikhengi, aur aap khud chunenge."
  ),
  "trust.quality": t(
    "You approve the work phase by phase, with free changes until you are happy, and you pay the next 40% only after you approve phase 2.",
    "आप हर फेज़ का काम देखकर मंज़ूर करते हैं, मंज़ूरी तक मुफ़्त बदलाव के साथ, और अगला 40% सिर्फ़ फेज़ 2 मंज़ूर करने के बाद देते हैं।",
    "Aap har phase ka kaam dekh kar approve karte hain, approve karne tak free changes ke saath, aur agla 40% sirf phase 2 approve karne ke baad dete hain."
  ),
  "trust.gst": t(
    "Yes, prices are + 18% GST. You get a payment receipt for every payment.",
    "हाँ, कीमतें + 18% GST हैं। हर पेमेंट की रसीद आपको मिलती है।",
    "Haan, prices + 18% GST hain. Har payment ki receipt aapko milti hai."
  ),
  "trust.call_first": t(
    "Sure! Tap below and our team will chat or call you.",
    "ज़रूर! नीचे टैप कीजिए, हमारी टीम आपसे चैट या कॉल करेगी।",
    "Zaroor! Neeche tap kijiye, hamari team aapse chat ya call karegi."
  ),
  "trust.why_cheap": t(
    "Simple work starts at {low} so small businesses can begin easily. You see the work and approve it before paying more.",
    "आसान काम {low} से शुरू होता है ताकि छोटे बिज़नेस आसानी से शुरुआत कर सकें। आगे पेमेंट करने से पहले आप काम देखकर मंज़ूर करते हैं।",
    "Simple kaam {low} se shuru hota hai taaki chhote businesses aasani se shuru kar sakein. Aage pay karne se pehle aap kaam dekhte aur approve karte hain."
  ),
  "trust.no_expert": t(
    "That rarely happens, but if no expert accepts within {hours} hours, your 20% is refunded in full.",
    "ऐसा कम ही होता है, लेकिन अगर {hours} घंटे में कोई एक्सपर्ट स्वीकार नहीं करता, तो आपका 20% पूरा वापस कर दिया जाएगा।",
    "Aisa kam hi hota hai, par agar {hours} ghante mein koi expert accept nahi karta, to aapka 20% poora refund ho jayega."
  ),
  "trust.reviews": t(
    "Sure, here's what our clients say: {link}. You'll also see each expert's ratings before you choose.",
    "ज़रूर, देखिए हमारे क्लाइंट क्या कहते हैं: {link}\nचुनने से पहले आप हर एक्सपर्ट की रेटिंग भी देखेंगे।",
    "Zaroor, dekhiye hamare clients kya kehte hain: {link}\nChunne se pehle aap har expert ki ratings bhi dekhenge."
  ),
  "trust.details_pdf": t(
    "Here's your proposal: {link}. You can also download it as a PDF from there. I'm here if you have any questions.",
    "यह रहा आपका प्रपोज़ल: {link}\nवहाँ से आप इसे PDF में भी डाउनलोड कर सकते हैं। कोई सवाल हो तो मैं यहीं हूँ।",
    "Ye raha aapka proposal: {link}\nWahan se aap ise PDF mein bhi download kar sakte hain. Koi sawaal ho to main yahin hoon."
  ),
  "trust.busy": t("No problem! When should I remind you?", "कोई बात नहीं! कब याद दिलाऊँ?", "Koi baat nahi! Kab yaad dilaun?"),
  "trust.partner": t(
    "Of course. Here's the proposal link to share with them: {link}. Happy to answer their questions too.",
    "ज़रूर। उनके साथ शेयर करने के लिए प्रपोज़ल लिंक: {link}\nउनके सवालों के जवाब देने में भी खुशी होगी।",
    "Zaroor. Unke saath share karne ke liye proposal link: {link}\nUnke sawaalon ke jawab dene mein bhi khushi hogi."
  ),
});

// Prices inside these fixed texts come from the price table; these are the default table's values, used
// only when the caller passes nothing (responder.js passes the live table's numbers).
const DEFAULT_VARS = Object.freeze({
  "trust.improve_site": { low: 8000, high: 30000 },
  "trust.why_cheap": { low: 2000 },
  "fixed.refund": { link: "https://catalance.in/refund-policy" },
  // {rounds}: callers pass the AI PM's live number (change-rounds.js; "unlimited" with No limit, the default).
  change_rounds: { rounds: "unlimited" },
  change_rounds_free: { rounds: "unlimited" },
  "trust.changes": { rounds: "unlimited" },
  "trust.quality": { rounds: "unlimited" },
});

export const REQUIRED_ANSWER_KEYS = Object.freeze([
  "hello", "hello_service", "welcome_back", "business_q", "business_other_q", "inspiration_intro", "style_q", "seo_link_q",
  "budget_reco", "options", "options_monthly", "options_combo", "budget_too_low", "price_range", "price_from", "name_q", "proposal",
  "pay_button", "paid", "invoice_note", "experts_intro", "experts_sent", "accepted_one", "accepted_many", "still_finding",
  "no_accept_refund", "pay_failed", "later", "think", "busy_q", "reminder", "followup_1", "followup_2", "talk_reply", "after_hours",
  "talk_prefill", "addon", "smaller_scope", "fast_delivery", "continue_q", "freelancer", "proposal_link", "partner", "voice_note",
  "not_understood", "about", "differentiators",
  "fixed.refund", "fixed.gst", "fixed.who", "fixed.login", "fixed.hours", "fixed.no_expert",
  "trust.scam", "trust.pay_before", "trust.pay_after", "trust.cash_emi", "trust.expert_disappears", "trust.direct_deal",
  "trust.cheaper_elsewhere", "trust.cheaper", "trust.past_work", "trust.ownership", "trust.domain_hosting", "trust.changes",
  "trust.deadline", "trust.fast", "trust.privacy", "trust.location", "trust.bot", "trust.improve_site", "trust.multi_service",
  "trust.freelancer", "trust.think", "trust.experts_before_pay", "trust.quality", "trust.gst", "trust.call_first", "trust.why_cheap",
  "trust.no_expert", "trust.reviews", "trust.details_pdf", "trust.busy", "trust.partner",
]);
/** Keys added beyond the contract. */
export const EXTRA_ANSWER_KEYS = Object.freeze([
  "price_any", "ask_expert", "trust.cheaper_short", "more_services_q",
  "payment_plan", "payment_plan_short", "refund_48h", "change_rounds", "change_rounds_free", "pm_updates", "receipt_note",
  "talk_prefill_bare",
]);

// ---------------------------------------------------------------- button labels (≤ 20 characters)

// A label may list variants: the first that fits 20 characters is used ({first} = first word of {name}).
export const LABELS = Object.freeze({
  continue: t("Continue", "आगे बढ़ें", "Aage badhein"),
  talk: t("Talk to a human", "इंसान से बात करें", "Insaan se baat karo"),
  new_project: t("New project", "नया प्रोजेक्ट", "Naya project"),
  view_proposal: t("View proposal", "प्रपोज़ल देखें", "Proposal dekhein"),
  see_experts: t("See experts", "एक्सपर्ट देखें", "Experts dekhein"),
  send_request: t("Send request", "रिक्वेस्ट भेजें", "Request bhejein"),
  send_top3: t("Send to top 3", "टॉप 3 को भेजें", "Top 3 ko bhejein"),
  view_project: t("View project", "प्रोजेक्ट देखें", "Project dekhein"),
  view_profile: t("View profile", "प्रोफ़ाइल देखें", "Profile dekhein"),
  yes_add: t("Yes, add these", "हाँ, जोड़ दें", "Haan, add karo"),
  something_else: t("Something else", "कुछ और", "Kuch aur"),
  more_services: t("More services", "और सर्विस", "Aur services"),
  yes: t("Yes", "हाँ", "Haan"),
  no: t("No", "नहीं", "Nahi"),
  this_evening: t("This evening", "आज शाम", "Aaj shaam"),
  tomorrow: t("Tomorrow", "कल", "Kal"),
  no_need: t("No need", "ज़रूरत नहीं", "Zaroorat nahi"),
  try_again: t("Try again", "फिर कोशिश करें", "Dobara try karein"),
  basic: t(["Basic {price}", "Basic"], ["बेसिक {price}", "बेसिक"], ["Basic {price}", "Basic"]),
  // A price too long for "Recommended ₹1,42,000" (21) keeps the price: "Go with ₹1,42,000".
  recommended: t(["Recommended {price}", "Go with {price}", "Recommended"], ["सुझाया गया {price}", "{price} ठीक है", "सुझाया गया"], ["Recommended {price}", "{price} theek hai", "Recommended"]),
  smaller_start: t("Smaller start", "छोटी शुरुआत", "Chhoti shuruaat"),
  style: t("Style {n}", "स्टाइल {n}", "Style {n}"),
  menu: t("Menu", "मेन्यू", "Menu"),
  choose_service: t("Choose service", "सर्विस चुनें", "Service chunein"),
  choose_business: t("Choose business", "बिज़नेस चुनें", "Business chunein"),
  hire: t(["Hire {name}", "Hire {first}", "Hire"], ["{name} को चुनें", "{first} को चुनें", "चुनें"], ["Hire {name}", "Hire {first}", "Hire"]),
  add_it: t("Add it", "जोड़ दें", "Add karo"),
  no_thanks: t("No, thanks", "नहीं, धन्यवाद", "Nahi, shukriya"),
  go_ahead: t(["Go with {price}", "Go ahead"], ["{price} ठीक है", "ठीक है"], ["{price} theek hai", "Theek hai"]),
});

export const REQUIRED_LABEL_KEYS = Object.freeze([
  "continue", "talk", "view_proposal", "see_experts", "send_request", "send_top3", "view_project", "yes_add", "something_else",
  "yes", "no", "this_evening", "tomorrow", "no_need", "try_again", "basic", "recommended", "style", "menu", "choose_service",
  "choose_business", "hire", "add_it", "no_thanks", "go_ahead", "new_project", "smaller_start",
]);

// ---------------------------------------------------------------- step 2b fallback questions (planner.js)

const q = (text, options = [], kind = "question") => ({ text, options, kind });

/** QUESTION_BANK[topic][language] = { text, options: [title], kind }. Used when the AI planner can't answer. */
export const QUESTION_BANK = Object.freeze({
  goal: t(
    q("What should the website do for you most?", ["Get enquiries", "Take orders", "Show my work"]),
    q("वेबसाइट से आपको सबसे ज़्यादा क्या चाहिए?", ["पूछताछ पाना", "ऑर्डर लेना", "अपना काम दिखाना"]),
    q("Website se sabse zyada kya chahiye?", ["Enquiries lena", "Orders lena", "Apna kaam dikhana"])
  ),
  customers: t(
    q("Who are your customers?", ["Local people", "Tourists", "Businesses"]),
    q("आपके ग्राहक कौन हैं?", ["आस-पास के लोग", "पर्यटक", "बिज़नेस"]),
    q("Aapke customers kaun hain?", ["Local log", "Tourists", "Businesses"])
  ),
  look: t(
    q("Which look do you like: modern, classic or bold?", ["Modern", "Classic", "Bold"]),
    q("आपको कैसा लुक पसंद है: मॉडर्न, क्लासिक या बोल्ड?", ["मॉडर्न", "क्लासिक", "बोल्ड"]),
    q("Kaunsa look pasand hai: modern, classic ya bold?", ["Modern", "Classic", "Bold"])
  ),
  existing: t(
    q("Do you already have a website or logo?", ["Yes", "No"]),
    q("क्या आपके पास पहले से वेबसाइट या लोगो है?", ["हाँ", "नहीं"]),
    q("Kya aapke paas pehle se website ya logo hai?", ["Haan", "Nahi"])
  ),
  must_haves: t(
    q("For {a_business}, the most useful parts are {items}. Shall I include these?", ["Yes, add these", "Something else"], "recommendation"),
    q("{business} के लिए {items} सबसे काम के हैं। जोड़ दूँ?", ["हाँ, जोड़ दें", "कुछ और"], "recommendation"),
    q("{business} ke liye {items} sabse kaam ke hain. Add kar doon?", ["Haan, add karo", "Kuch aur"], "recommendation")
  ),
  products: t(
    q("What do you sell?", ["Clothes", "Food items", "Something else"]),
    q("आप क्या बेचते हैं?", ["कपड़े", "खाने का सामान", "कुछ और"]),
    q("Aap kya bechte hain?", ["Kapde", "Khane ka saamaan", "Kuch aur"])
  ),
  product_count: t(
    q("Roughly how many products?", ["Less than 20", "20 to 50", "More than 50"]),
    q("लगभग कितने प्रोडक्ट होंगे?", ["20 से कम", "20 से 50", "50 से ज़्यादा"]),
    q("Lagbhag kitne products honge?", ["20 se kam", "20 se 50", "50 se zyada"])
  ),
  payment_delivery: t(
    q("How should payment and delivery work?", ["Online payment", "Cash on delivery", "Both"]),
    q("पेमेंट और डिलीवरी कैसे चाहिए?", ["ऑनलाइन पेमेंट", "कैश ऑन डिलीवरी", "दोनों"]),
    q("Payment aur delivery kaise chahiye?", ["Online payment", "Cash on delivery", "Dono"])
  ),
  app_purpose: t(
    q("What should the app do for you most?", ["Take orders", "Take bookings", "Something else"]),
    q("ऐप से सबसे ज़्यादा क्या करवाना है?", ["ऑर्डर लेना", "बुकिंग लेना", "कुछ और"]),
    q("App se sabse zyada kya karwana hai?", ["Orders lena", "Booking lena", "Kuch aur"])
  ),
  app_users: t(
    q("Who will use the app?", ["My customers", "My team", "Both"]),
    q("ऐप कौन इस्तेमाल करेगा?", ["मेरे ग्राहक", "मेरी टीम", "दोनों"]),
    q("App kaun use karega?", ["Mere customers", "Meri team", "Dono"])
  ),
  platforms: t(
    q("Which phones is the app for: Android, iPhone or both?", ["Android", "iPhone", "Both"]),
    q("ऐप किन फ़ोन के लिए चाहिए: Android, iPhone या दोनों?", ["Android", "iPhone", "दोनों"]),
    q("App kin phones ke liye chahiye: Android, iPhone ya dono?", ["Android", "iPhone", "Dono"])
  ),
  social_platforms: t(
    q("Where should your posts go: Instagram, Facebook or both?", ["Instagram", "Facebook", "Both"]),
    q("आपकी पोस्ट कहाँ जानी चाहिए: Instagram, Facebook या दोनों?", ["Instagram", "Facebook", "दोनों"]),
    q("Aapke posts kahan chahiye: Instagram, Facebook ya dono?", ["Instagram", "Facebook", "Dono"])
  ),
  tone: t(
    q("What feel should your posts have?", ["Fun", "Professional", "Premium"]),
    q("आपकी पोस्ट का अंदाज़ कैसा हो?", ["मज़ेदार", "प्रोफ़ेशनल", "प्रीमियम"]),
    q("Posts ka feel kaisa ho?", ["Fun", "Professional", "Premium"])
  ),
  posts_per_month: t(
    q("How many posts a month would you like?", ["8 a month", "12 a month", "20 a month"]),
    q("महीने में कितनी पोस्ट चाहिए?", ["8 पोस्ट", "12 पोस्ट", "20 पोस्ट"]),
    q("Mahine mein kitne posts chahiye?", ["8 posts", "12 posts", "20 posts"])
  ),
  website_url: t(
    q("What's your website link?", ["No website yet"]),
    q("आपकी वेबसाइट का लिंक क्या है?", ["वेबसाइट नहीं है"]),
    q("Aapki website ka link kya hai?", ["Website nahi hai"])
  ),
  area: t(
    q("Which city or area do you want customers from?", ["My city only", "Whole state", "All of India"]),
    q("आपको किस शहर या इलाके से ग्राहक चाहिए?", ["सिर्फ़ मेरा शहर", "पूरा राज्य", "पूरा भारत"]),
    q("Kis city ya area se customers chahiye?", ["Sirf meri city", "Poora state", "Poora India"])
  ),
  main_services: t(
    q("What should people find you for on Google?", []),
    q("Google पर लोग आपको किस चीज़ के लिए ढूँढें?", []),
    q("Google par log aapko kis cheez ke liye dhoondhein?", [])
  ),
  promote: t(
    q("What would you like to promote?", ["My business", "An offer", "A product"]),
    q("आप किस चीज़ का प्रचार करना चाहते हैं?", ["अपना बिज़नेस", "कोई ऑफ़र", "कोई प्रोडक्ट"]),
    q("Aap kis cheez ko promote karna chahte hain?", ["Apna business", "Koi offer", "Koi product"])
  ),
  ads_goal: t(
    q("What do you want most from the ads?", ["Calls", "WhatsApp chats", "Sales"]),
    q("विज्ञापन से सबसे ज़्यादा क्या चाहिए?", ["कॉल", "WhatsApp चैट", "बिक्री"]),
    q("Ads se sabse zyada kya chahiye?", ["Calls", "WhatsApp chats", "Sales"])
  ),
  business_name: t(
    q("What's your business name?", []),
    q("आपके बिज़नेस का नाम क्या है?", []),
    q("Aapke business ka naam kya hai?", [])
  ),
  feel: t(
    q("What feel should the logo have?", ["Modern", "Classic", "Fun", "Premium"]),
    q("लोगो का अंदाज़ कैसा हो?", ["मॉडर्न", "क्लासिक", "मज़ेदार", "प्रीमियम"]),
    q("Logo ka feel kaisa ho?", ["Modern", "Classic", "Fun", "Premium"])
  ),
  colours: t(
    q("Any colours you like?", ["Bright colours", "Dark colours", "You suggest"]),
    q("कोई रंग जो आपको पसंद हों?", ["चमकीले रंग", "गहरे रंग", "आप सुझाइए"]),
    q("Koi colours jo aapko pasand hon?", ["Bright colours", "Dark colours", "Aap suggest karo"])
  ),
  problem: t(
    q("What needs fixing on your website?", ["It's slow", "Something is broken", "Content update"]),
    q("वेबसाइट में क्या ठीक करना है?", ["धीमी चलती है", "कुछ खराब है", "कंटेंट बदलना है"]),
    q("Website mein kya theek karna hai?", ["Slow chalti hai", "Kuch kharab hai", "Content update"])
  ),
  bot_purpose: t(
    q("What should the chatbot do for you most?", ["Answer questions", "Take orders", "Book appointments"]),
    q("चैटबॉट से सबसे ज़्यादा क्या करवाना है?", ["सवालों के जवाब", "ऑर्डर लेना", "अपॉइंटमेंट बुकिंग"]),
    q("Chatbot se sabse zyada kya karwana hai?", ["Sawaalon ke jawab", "Orders lena", "Appointment booking"])
  ),
  bot_channel: t(
    q("Where should the chatbot work?", ["WhatsApp", "Website", "Both"]),
    q("चैटबॉट कहाँ चाहिए?", ["WhatsApp", "वेबसाइट", "दोनों"]),
    q("Chatbot kahan chahiye?", ["WhatsApp", "Website", "Dono"])
  ),
  need: t(
    q("What work do you need? Just tell me in a few words.", []),
    q("आपको क्या काम करवाना है? बस कुछ शब्दों में बताइए।", []),
    q("Aapko kya kaam karwana hai? Bas 2 to 3 words mein bataiye.", [])
  ),
  automate_what: t(
    q("Which work would you like to automate?", ["Replies to customers", "Follow-ups", "Data entry"]),
    q("कौन सा काम ऑटोमेट करवाना है?", ["ग्राहकों को जवाब", "फ़ॉलो-अप", "डेटा एंट्री"]),
    q("Kaunsa kaam automate karwana hai?", ["Customers ko reply", "Follow-ups", "Data entry"])
  ),
  existing_tools: t(
    q("What do you use today to manage this work?", ["Excel or Sheets", "Other software", "Nothing yet"]),
    q("अभी यह काम किससे संभालते हैं?", ["Excel या Sheets", "कोई और सॉफ़्टवेयर", "अभी कुछ नहीं"]),
    q("Abhi ye kaam kisse sambhalte hain?", ["Excel ya Sheets", "Koi aur software", "Abhi kuch nahi"])
  ),
  creative_what: t(
    q("What would you like designed?", ["Social media posts", "Posters or flyers", "Brochure or menu"]),
    q("आपको क्या डिज़ाइन करवाना है?", ["सोशल मीडिया पोस्ट", "पोस्टर या फ़्लायर", "ब्रोशर या मेन्यू"]),
    q("Aapko kya design karwana hai?", ["Social media posts", "Poster ya flyer", "Brochure ya menu"])
  ),
  creative_count: t(
    q("Roughly how many designs do you need?", ["1 to 5", "5 to 15", "More than 15"]),
    q("लगभग कितने डिज़ाइन चाहिए?", ["1 से 5", "5 से 15", "15 से ज़्यादा"]),
    q("Lagbhag kitne designs chahiye?", ["1 se 5", "5 se 15", "15 se zyada"])
  ),
  software_purpose: t(
    q("What should the software do for you most?", ["Manage customers", "Billing and stock", "Something else"]),
    q("सॉफ़्टवेयर से सबसे ज़्यादा क्या करवाना है?", ["ग्राहक संभालना", "बिलिंग और स्टॉक", "कुछ और"]),
    q("Software se sabse zyada kya karwana hai?", ["Customers sambhalna", "Billing aur stock", "Kuch aur"])
  ),
  software_users: t(
    q("Who will use the software?", ["My team", "My customers", "Both"]),
    q("सॉफ़्टवेयर कौन इस्तेमाल करेगा?", ["मेरी टीम", "मेरे ग्राहक", "दोनों"]),
    q("Software kaun use karega?", ["Meri team", "Mere customers", "Dono"])
  ),
  lead_target: t(
    q("Who do you want as customers?", ["Local people", "Businesses", "Both"]),
    q("आपको किस तरह के ग्राहक चाहिए?", ["आस-पास के लोग", "बिज़नेस", "दोनों"]),
    q("Aapko kis tarah ke customers chahiye?", ["Local log", "Businesses", "Dono"])
  ),
  lead_channel: t(
    q("How should new leads reach you?", ["Phone calls", "WhatsApp", "Email or form"]),
    q("नए ग्राहक आप तक कैसे पहुँचें?", ["फ़ोन कॉल", "WhatsApp", "ईमेल या फ़ॉर्म"]),
    q("Naye customers aap tak kaise pahunchein?", ["Phone calls", "WhatsApp", "Email ya form"])
  ),
  video_type: t(
    q("What kind of video do you need?", ["Ad video", "Product video", "Reels"]),
    q("आपको किस तरह का वीडियो चाहिए?", ["विज्ञापन वीडियो", "प्रोडक्ट वीडियो", "रील्स"]),
    q("Aapko kis tarah ka video chahiye?", ["Ad video", "Product video", "Reels"])
  ),
  video_count: t(
    q("How many videos do you need?", ["1 video", "2 to 5", "More than 5"]),
    q("कितने वीडियो चाहिए?", ["1 वीडियो", "2 से 5", "5 से ज़्यादा"]),
    q("Kitne videos chahiye?", ["1 video", "2 se 5", "5 se zyada"])
  ),
  video_use: t(
    q("Where will the video be used?", ["Instagram", "YouTube", "Website or ads"]),
    q("वीडियो कहाँ इस्तेमाल होगा?", ["Instagram", "YouTube", "वेबसाइट या विज्ञापन"]),
    q("Video kahan use hoga?", ["Instagram", "YouTube", "Website ya ads"])
  ),
  model_what: t(
    q("What should be made in 3D?", ["A product", "Building or interior", "Something else"]),
    q("3D में क्या बनवाना है?", ["कोई प्रोडक्ट", "बिल्डिंग या इंटीरियर", "कुछ और"]),
    q("3D mein kya banwana hai?", ["Koi product", "Building ya interior", "Kuch aur"])
  ),
  model_use: t(
    q("What is the 3D model for?", ["Website or ads", "Printing", "Something else"]),
    q("3D मॉडल किस काम के लिए है?", ["वेबसाइट या विज्ञापन", "प्रिंटिंग", "कुछ और"]),
    q("3D model kis kaam ke liye hai?", ["Website ya ads", "Printing", "Kuch aur"])
  ),
  writing_what: t(
    q("What would you like written?", ["Website text", "Blogs or articles", "Social media posts"]),
    q("आपको क्या लिखवाना है?", ["वेबसाइट का टेक्स्ट", "ब्लॉग या आर्टिकल", "सोशल मीडिया कैप्शन"]),
    q("Aapko kya likhwana hai?", ["Website text", "Blogs ya articles", "Social media posts"])
  ),
  writing_count: t(
    q("Roughly how much writing do you need?", ["A few pages", "4 to 8 a month", "More than 8 a month"]),
    q("लगभग कितना लिखवाना है?", ["कुछ पेज", "महीने में 4 से 8", "महीने में 8 से अधिक"]),
    q("Lagbhag kitna likhwana hai?", ["Kuch pages", "4 se 8 har mahine", "8+ har mahine"])
  ),
  support_channel: t(
    q("Where should your customers get help?", ["Phone calls", "WhatsApp or chat", "Email"]),
    q("ग्राहकों को मदद कहाँ मिलनी चाहिए?", ["फ़ोन कॉल", "WhatsApp या चैट", "ईमेल"]),
    q("Customers ko madad kahan milni chahiye?", ["Phone calls", "WhatsApp ya chat", "Email"])
  ),
  support_volume: t(
    q("Roughly how many customer messages or calls a day?", ["Up to 20", "20 to 100", "More than 100"]),
    q("रोज़ लगभग कितने मैसेज या कॉल आते हैं?", ["20 तक", "20 से 100", "100 से ज़्यादा"]),
    q("Roz lagbhag kitne messages ya calls aate hain?", ["20 tak", "20 se 100", "100 se zyada"])
  ),
  crm_purpose: t(
    q("What should the CRM or ERP manage?", ["Leads and sales", "Stock and billing", "Staff and tasks"]),
    q("CRM या ERP से क्या संभालना है?", ["लीड और बिक्री", "स्टॉक और बिलिंग", "स्टाफ़ और काम"]),
    q("CRM ya ERP se kya sambhalna hai?", ["Leads aur sales", "Stock aur billing", "Staff aur tasks"])
  ),
  crm_users: t(
    q("How many people in your team will use it?", ["1 to 5", "5 to 20", "More than 20"]),
    q("आपकी टीम में कितने लोग इसे इस्तेमाल करेंगे?", ["1 से 5", "5 से 20", "20 से ज़्यादा"]),
    q("Aapki team mein kitne log ise use karenge?", ["1 se 5", "5 se 20", "20 se zyada"])
  ),
  voice_purpose: t(
    q("What should the voice agent do on calls?", ["Answer questions", "Book appointments", "Follow up leads"]),
    q("वॉइस एजेंट कॉल पर क्या करे?", ["सवालों के जवाब", "अपॉइंटमेंट बुक करे", "लीड को फ़ॉलो-अप"]),
    q("Voice agent call par kya kare?", ["Sawaalon ke jawab", "Appointment booking", "Leads ko follow-up"])
  ),
  voice_language: t(
    q("Which language should the calls be in?", ["Hindi", "English", "Both"]),
    q("कॉल किस भाषा में होनी चाहिए?", ["हिंदी", "अंग्रेज़ी", "दोनों"]),
    q("Calls kis language mein honi chahiye?", ["Hindi", "English", "Dono"])
  ),
});

// ---------------------------------------------------------------- recommendations by business

const mh = (core, extra) => ({ core, extra });
/** MUST_HAVES[business][language] = { core: [3 most useful parts], extra: [2 more for Recommended] }. */
export const MUST_HAVES = Object.freeze({
  restaurant: t(
    mh(["a menu", "WhatsApp orders", "Google Maps"], ["table booking", "online orders"]),
    mh(["मेन्यू", "WhatsApp ऑर्डर", "Google Maps"], ["टेबल बुकिंग", "ऑनलाइन ऑर्डर"]),
    mh(["menu", "WhatsApp order", "Google Maps"], ["table booking", "online order"])
  ),
  clothing: t(
    mh(["a product catalogue", "WhatsApp orders", "an Instagram link"], ["online payments", "a size guide"]),
    mh(["प्रोडक्ट कैटलॉग", "WhatsApp ऑर्डर", "Instagram लिंक"], ["ऑनलाइन पेमेंट", "साइज़ गाइड"]),
    mh(["product catalogue", "WhatsApp order", "Instagram link"], ["online payment", "size guide"])
  ),
  clinic: t(
    mh(["appointment booking", "a list of treatments", "Google Maps"], ["patient reviews", "WhatsApp chat"]),
    mh(["अपॉइंटमेंट बुकिंग", "इलाज की सूची", "Google Maps"], ["मरीज़ों के रिव्यू", "WhatsApp चैट"]),
    mh(["appointment booking", "treatments ki list", "Google Maps"], ["patient reviews", "WhatsApp chat"])
  ),
  real_estate: t(
    mh(["property listings", "an enquiry form", "WhatsApp chat"], ["photo galleries", "location maps"]),
    mh(["प्रॉपर्टी लिस्टिंग", "पूछताछ फ़ॉर्म", "WhatsApp चैट"], ["फ़ोटो गैलरी", "लोकेशन मैप"]),
    mh(["property listings", "enquiry form", "WhatsApp chat"], ["photo gallery", "location map"])
  ),
  coaching: t(
    mh(["course details", "an enquiry form", "student results"], ["demo class booking", "WhatsApp chat"]),
    mh(["कोर्स की जानकारी", "पूछताछ फ़ॉर्म", "छात्रों के रिज़ल्ट"], ["डेमो क्लास बुकिंग", "WhatsApp चैट"]),
    mh(["course details", "enquiry form", "students ke results"], ["demo class booking", "WhatsApp chat"])
  ),
  salon_gym: t(
    mh(["services and rates", "online booking", "Google Maps"], ["a photo gallery", "membership plans"]),
    mh(["सर्विस और रेट", "ऑनलाइन बुकिंग", "Google Maps"], ["फ़ोटो गैलरी", "मेंबरशिप प्लान"]),
    mh(["services aur rates", "online booking", "Google Maps"], ["photo gallery", "membership plans"])
  ),
  b2b: t(
    mh(["a product catalogue", "an enquiry form", "a company profile"], ["a client list", "WhatsApp chat"]),
    mh(["प्रोडक्ट कैटलॉग", "पूछताछ फ़ॉर्म", "कंपनी प्रोफ़ाइल"], ["क्लाइंट लिस्ट", "WhatsApp चैट"]),
    mh(["product catalogue", "enquiry form", "company profile"], ["client list", "WhatsApp chat"])
  ),
  shop: t(
    mh(["a product list", "WhatsApp orders", "Google Maps"], ["an offers section", "home delivery details"]),
    mh(["प्रोडक्ट लिस्ट", "WhatsApp ऑर्डर", "Google Maps"], ["ऑफ़र सेक्शन", "होम डिलीवरी की जानकारी"]),
    mh(["product list", "WhatsApp order", "Google Maps"], ["offers section", "home delivery details"])
  ),
  services: t(
    mh(["a list of services", "an enquiry form", "client reviews"], ["WhatsApp chat", "a photo gallery"]),
    mh(["सर्विस की सूची", "पूछताछ फ़ॉर्म", "क्लाइंट रिव्यू"], ["WhatsApp चैट", "फ़ोटो गैलरी"]),
    mh(["services ki list", "enquiry form", "client reviews"], ["WhatsApp chat", "photo gallery"])
  ),
  other: t(
    mh(["a list of services", "an enquiry form", "WhatsApp chat"], ["a photo gallery", "Google Maps"]),
    mh(["सर्विस की सूची", "पूछताछ फ़ॉर्म", "WhatsApp चैट"], ["फ़ोटो गैलरी", "Google Maps"]),
    mh(["services ki list", "enquiry form", "WhatsApp chat"], ["photo gallery", "Google Maps"])
  ),
});

/** "all that + " in each language (Recommended = everything in Basic plus more). */
export const ALL_THAT = Object.freeze(t("all that + ", "यह सब + ", "ye sab + "));

/** Fallback "what you get" lists per service (responder.describeOptions when the AI can't write them). */
export const OPTION_INCLUDES = Object.freeze({
  store: t(
    mh(["product pages", "online payment", "order updates"], ["discount codes", "delivery tracking"]),
    mh(["प्रोडक्ट पेज", "ऑनलाइन पेमेंट", "ऑर्डर अपडेट"], ["डिस्काउंट कोड", "डिलीवरी ट्रैकिंग"]),
    mh(["product pages", "online payment", "order updates"], ["discount codes", "delivery tracking"])
  ),
  app: t(
    mh(["main screens", "sign in", "notifications"], ["online payments", "reports for you"]),
    mh(["मुख्य स्क्रीन", "साइन इन", "नोटिफ़िकेशन"], ["ऑनलाइन पेमेंट", "आपके लिए रिपोर्ट"]),
    mh(["main screens", "sign in", "notifications"], ["online payment", "aapke liye reports"])
  ),
  seo: t(
    mh(["Google Business Profile", "local search"], ["full SEO for your website"]),
    mh(["Google Business Profile", "लोकल सर्च"], ["आपकी वेबसाइट का पूरा SEO"]),
    mh(["Google Business Profile", "local search"], ["website ka poora SEO"])
  ),
  social: t(
    mh(["posts and reels every month"], ["more reels", "stories"]),
    mh(["हर महीने पोस्ट और रील्स"], ["ज़्यादा रील्स", "स्टोरीज़"]),
    mh(["har mahine posts aur reels"], ["zyada reels", "stories"])
  ),
  ads: t(
    mh(["ads on one platform", "setup and management"], ["ads on both Google and Meta"]),
    mh(["एक प्लेटफ़ॉर्म पर विज्ञापन", "सेटअप और मैनेजमेंट"], ["Google और Meta दोनों पर विज्ञापन"]),
    mh(["ek platform par ads", "setup aur management"], ["Google aur Meta dono par ads"])
  ),
  // Both options name the logo (what was asked), never website parts.
  logo: t(
    mh(["a logo in your style", "colour choices"], ["more logo options", "visiting card design"]),
    mh(["आपके स्टाइल में लोगो", "रंगों के विकल्प"], ["लोगो के ज़्यादा विकल्प", "विज़िटिंग कार्ड डिज़ाइन"]),
    mh(["aapke style mein logo", "colour options"], ["zyada logo options", "visiting card design"])
  ),
  fix: t(
    mh(["the fix you need"], ["a full check of your website"]),
    mh(["जो ठीक करना है वह"], ["पूरी वेबसाइट की जाँच"]),
    mh(["jo theek karna hai wo"], ["poori website ka check"])
  ),
  chatbot: t(
    mh(["a chatbot for common questions", "replies on WhatsApp"], ["chatbot orders or bookings", "handover to your team"]),
    mh(["आम सवालों के लिए चैटबॉट", "WhatsApp पर जवाब"], ["चैटबॉट से ऑर्डर या बुकिंग", "आपकी टीम को हैंडओवर"]),
    mh(["common sawaalon ke liye chatbot", "WhatsApp par reply"], ["chatbot se orders ya booking", "aapki team ko handover"])
  ),
  other: t(mh(["the must haves"], ["the extras"]), mh(["ज़रूरी चीज़ें"], ["extras"]), mh(["zaroori cheezein"], ["extras"])),
});

// ---------------------------------------------------------------- filling templates

const MONEY_VARS = new Set(["amount", "low", "high", "basic", "recommended", "total", "price"]);

const articleFor = (word) => (/^(?:[aeio]|u(?![ns]i)|hour|honest)/i.test(String(word).trim()) ? "an" : "a");

// {office} (fixed.who, trust.location), {office_in} (English differentiator), {office_of} (Hindi and Hinglish differentiator).
const OFFICE_WORDS = Object.freeze({
  office: {
    en: (a) => ` with its office in ${a}`,
    hi: (a) => `, जिसका ऑफ़िस ${a} में है`,
    hinglish: (a) => `, jiska office ${a} mein hai`,
  },
  office_in: { en: (a) => ` in ${a}`, hi: (a) => ` ${a} में`, hinglish: (a) => ` ${a} mein` },
  office_of: { en: (a) => `in ${a}, `, hi: (a) => `${a} की `, hinglish: (a) => `${a} ki ` },
});

const resolveVar = (name, vars, language) => {
  const lang = langOf(language);
  if (name === "a_service") {
    const value = vars.service ?? vars.services;
    const first = Array.isArray(value) ? value[0] : value;
    return first == null || first === "" ? "" : serviceName(first, lang, { article: true });
  }
  if (name === "a_business") {
    const value = vars.business;
    if (value == null || value === "") return "";
    const word = BUSINESS_KEYS.includes(value) ? businessName(value, lang) : String(value);
    return lang === "en" ? `${articleFor(word)} ${word}` : word;
  }
  if (name === "first") return String(vars.name ?? "").trim().split(/\s+/)[0] || "";
  // The office address comes from the admin's company details ({address}); no address leaves the words out.
  if (name === "office" || name === "office_in" || name === "office_of") {
    const address = String(vars.address ?? "").replace(/\s+/g, " ").trim().replace(/[.।]+$/, "");
    if (!address) return "";
    return OFFICE_WORDS[name][lang](address);
  }
  const value = vars[name];
  if (value === undefined || value === null) return undefined;
  if (name === "service" || name === "services") {
    const list = (Array.isArray(value) ? value : [value]).map((v) =>
      SERVICE_KEYS.includes(v) ? serviceName(v, lang, { plural: name === "services" }) : String(v)
    );
    return joinList(list, lang);
  }
  if (name === "business" && BUSINESS_KEYS.includes(value)) return businessName(value, lang);
  if (MONEY_VARS.has(name)) {
    if (typeof value === "number") return formatMoney(value);
    if (/^\d[\d,]*(?:\.\d+)?$/.test(String(value).trim())) return `₹${String(value).trim()}`;
  }
  if (Array.isArray(value)) return joinList(value, lang);
  return String(value);
};

const fill = (template, vars, language, defaults = {}) => {
  const given = Object.fromEntries(Object.entries(vars || {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const merged = { ...defaults, ...given };
  let out = String(template).replace(/\{([a-zA-Z_]+)\}/g, (_, name) => {
    const value = resolveVar(name, merged, language);
    return value === undefined ? "" : value;
  });
  out = out
    .replace(/[ \t]+([,.!?।:;)])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  if (langOf(language) !== "hi" && /^[a-z]/.test(out)) out = out[0].toUpperCase() + out.slice(1);
  return out;
};

/**
 * Fixed text by key in the language (falls back to English), {var} placeholders filled.
 * Arrays (about, differentiators) come back as arrays. Unknown key → "".
 */
// Round 4 (C2): with a limit switched on in AI PM Control → Rules (rounds > 0), the change texts say the
// number (the AI PM asks a person past it); with "No limit" (0, the default) ANSWERS has no number.
const LIMITED_ROUND_ANSWERS = Object.freeze({
  change_rounds: t("{rounds} rounds of changes in each phase", "हर फेज़ में {rounds} राउंड तक बदलाव", "Har phase mein {rounds} rounds tak changes"),
  change_rounds_free: t("Up to {rounds} rounds of changes in each phase, free.", "हर फेज़ में {rounds} राउंड तक बदलाव, मुफ़्त।", "Har phase mein {rounds} rounds tak changes, free."),
  "trust.changes": t(
    "{rounds} rounds of changes in each phase, and 7 days of free bug fixes after launch.",
    "हर फेज़ में {rounds} राउंड तक बदलाव, और लॉन्च के बाद 7 दिन तक मुफ़्त bug fixes।",
    "Har phase mein {rounds} rounds tak changes, aur launch ke baad 7 din tak free bug fixes."
  ),
  "trust.quality": t(
    "You approve the work phase by phase, with {rounds} rounds of changes in each phase, and you pay the next 40% only after you approve phase 2.",
    "आप हर फेज़ का काम देखकर मंज़ूर करते हैं, हर फेज़ में {rounds} राउंड तक बदलाव के साथ, और अगला 40% सिर्फ़ फेज़ 2 मंज़ूर करने के बाद देते हैं।",
    "Aap har phase ka kaam dekh kar approve karte hain, har phase mein {rounds} rounds tak changes ke saath, aur agla 40% sirf phase 2 approve karne ke baad dete hain."
  ),
});
const hasRoundLimit = (vars) => Number.isInteger(Number(vars?.rounds)) && Number(vars?.rounds) > 0;

// Round 4 (C2): {hours} = Admin → WhatsApp Bot → Refunds → "Start the refund after (hours)" (48 by default).
// The sales scheduler (followups.js) sets the live value on every run; a caller may pass its own { hours }.
let liveRefundHours = 48;
export const setLiveRefundHours = (hours) => {
  const number = Number(hours);
  if (Number.isInteger(number) && number > 0 && number <= 336) liveRefundHours = number;
};
export const liveRefundHoursValue = () => liveRefundHours;

export const getAnswer = (key, language = "en", vars = {}) => {
  const entry = LIMITED_ROUND_ANSWERS[key] && hasRoundLimit(vars) ? LIMITED_ROUND_ANSWERS[key] : ANSWERS[key];
  if (!entry) return "";
  const lang = langOf(language);
  const template = entry[lang] ?? entry.en;
  const defaults = { plan: ANSWERS.payment_plan[lang], hours: String(liveRefundHours), ...(DEFAULT_VARS[key] || {}) };
  if (Array.isArray(template)) return template.map((line) => fill(line, vars, lang, defaults));
  return fill(template, vars, lang, defaults);
};

/**
 * Fills any template the same way getAnswer does (an admin's Bot Control text for a "sales.*" key).
 * {plan} defaults to the built-in payment plan in the language.
 */
export const fillAnswerTemplate = (template, language = "en", vars = {}) => {
  const lang = langOf(language);
  return fill(String(template ?? ""), vars, lang, { plan: ANSWERS.payment_plan[lang], hours: String(liveRefundHours) });
};

/** Button title by key in the language, always ≤ 20 characters (shorter variant, then clamped). Unknown key → the key. */
export const label = (key, language = "en", vars = {}) => {
  const lang = langOf(language);
  const entry = LABELS[key] || ANSWERS[key];
  if (!entry || Array.isArray(entry.en) && !LABELS[key]) return String(key ?? "");
  const raw = entry[lang] ?? entry.en;
  const variants = Array.isArray(raw) ? raw : [raw];
  let last = "";
  for (const variant of variants) {
    last = fill(variant, vars, lang);
    if (last.length <= MAX_BUTTON_TITLE) return last;
  }
  return `${last.slice(0, MAX_BUTTON_TITLE - 1).trimEnd()}…`;
};

/** One question-bank entry, filled for the lead ({business}, {a_business}, {items}). null for unknown topics. */
export const bankQuestion = (topic, language = "en", vars = {}) => {
  const entry = QUESTION_BANK[topic];
  if (!entry) return null;
  const lang = langOf(language);
  const row = entry[lang] ?? entry.en;
  return { kind: row.kind, text: fill(row.text, vars, lang), options: row.options.slice() };
};

/** Every fixed template string (all languages): the checker uses it to recognise pre-approved texts. */
export const allTemplates = () => {
  const out = [];
  const push = (value, lang) => {
    if (Array.isArray(value)) value.forEach((v) => push(v, lang));
    else if (typeof value === "string" && value.trim()) {
      out.push(value);
      // {plan} is a long sentence: also keep the text with the built-in plan in place.
      if (lang && value.includes("{plan}")) out.push(value.replaceAll("{plan}", ANSWERS.payment_plan[lang]));
    }
  };
  for (const entry of Object.values(ANSWERS)) for (const lang of ["en", "hi", "hinglish"]) push(entry[lang], lang);
  for (const entry of Object.values(QUESTION_BANK)) for (const lang of ["en", "hi", "hinglish"]) push(entry[lang]?.text);
  return out;
};

/** Short English fact sheet for AI prompts (what the bot may say). The caller adds the price table. */
export const factLines = ({ address = "", plan = "" } = {}) => {
  const skip = new Set([
    "trust.cheaper", "trust.cheaper_short", "trust.fast", "trust.freelancer", "trust.reviews", "trust.details_pdf", "trust.partner",
    "trust.busy", "trust.think", "trust.improve_site", "trust.why_cheap",
  ]);
  // Only the company words are filled here ({office}: the admin's address; {plan}: the payment line); price
  // placeholders stay for the AI to read.
  const vars = { address, plan: String(plan || "").trim() || ANSWERS.payment_plan.en };
  const company = (line) => line.replace(/\{(office|office_in|office_of|plan)\}/g, (_, name) => resolveVar(name, vars, "en") ?? "");
  const lines = [...ANSWERS.about.en, ...ANSWERS.differentiators.en].map(company);
  for (const key of Object.keys(ANSWERS)) {
    if (!(key.startsWith("fixed.") || key.startsWith("trust.")) || skip.has(key)) continue;
    lines.push(company(ANSWERS[key].en));
  }
  lines.push(
    "An existing website can be redesigned or improved (see the redesign row of the price table).",
    "Simple work starts at the lowest price of that service in the price table.",
    "Talk to a human: one tap opens a WhatsApp chat with our team (Mon to Sat, 9am to 9pm).",
    "Inspiration links are examples from the internet, never our own work; no free mock-ups."
  );
  return [...new Set(lines)];
};
