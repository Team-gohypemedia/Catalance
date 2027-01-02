// Part B (AI brain): what did the lead mean? Rules first (fast, no LLM), then one LLM JSON call for
// the rest (is the typed text really an answer to the pending question? which details does it give?).
//
//   const { understand } = createUnderstander({ llm, logger, model });
//   await understand({ text: "kitna lagega", lead, pending, stage })
//   → { intent: "price", trustKey: null, answer: { valid: false, reason: "price_question", ... }, fields: {...}, language: "hinglish", question: "kitna lagega" }
//
// Gibberish, "not sure" and a question back are never a valid answer. `fields` holds every detail the
// message gives (service, business, name of the business, city, link, volunteered budget/deadline,
// answers to other topics) so later steps are skipped and nothing is asked twice. Never throws.

import { BUSINESS_KEYS, COVERAGE, FORBIDDEN_TOPICS, SERVICE_KEYS, TOPIC_HINTS } from "./constants.js";
import { detectLanguage, looksLikeRealName } from "./language.js";
import { SELLS_ONLINE_RE } from "../../../lib/service-aliases.js"; // round 9
import {
  askJsonWithin,
  clampText,
  extractBudget,
  extractDays,
  extractUrl,
  isGibberish,
  isNotSure,
  isQuestionLike,
  matchOption,
  normText,
  wordCount,
} from "./validate.js";

export const INTENTS = Object.freeze([
  "answer", "price", "discount", "later", "think", "busy", "stop", "not_interested", "talk_to_human",
  "about", "trust", "side_question", "greeting", "menu", "freelancer", "proposal_link", "unclear",
]);
export const ANSWER_REASONS = Object.freeze(["empty", "gibberish", "not_sure", "question", "price_question", "unrelated", "unclear"]);

// ---------------------------------------------------------------- control intents (whole-message or explicit phrases)

const STOP_RE =
  /^(?:stop|unsubscribe|stop it|stop messages?|stop messaging(?: me)?|stop sending(?: messages)?|dont message(?: me)?|do not (?:message|contact)(?: me)?|band karo|band kar do|mat bhejo|message mat karo|msg mat karo|बंद करो|मत भेजो)[\s.!]*$|\b(?:stop|don'?t|do not) (?:sending|messaging|texting|message|contact) (?:me|us)\b|\bunsubscribe\b/i;
const NOT_INTERESTED_RE = /\bnot interested\b|\bno interest\b|\binterested nahi\b|\binterest nahi\b|\bdon'?t need (?:it|this|anything)(?: now)?\b|रुचि नहीं|इंटरेस्टेड नहीं/i;
const NOT_INTERESTED_WEAK_RE = /^(?:no thanks?|no thank you|nahi chahiye|nhi chahiye|mujhe nahi chahiye|abhi nahi chahiye|नहीं चाहिए)[\s.!]*$/i;
const LATER_RE =
  /^(?:later|maybe later|not now|abhi nahi|baad mein|baad me|baadme|later please|some other time|next time|will (?:get back|come back|let you know)(?: later)?|i'?ll (?:get back|come back|let you know|message (?:you )?later|check later)|baad mein (?:message|batata|batati|bataunga|bataungi|karte|karenge|dekhte)|baad me (?:message|batata|batati|bataunga|bataungi))[\s.!]*$|\bi'?ll get back to you\b|बाद में/i;
const THINK_RE = /\b(?:i'?ll|i will|let me|will|need to|have to|i need to|want to)\s+think\b|\bthink (?:about it|it over)\b|\bsoch(?:ta|ti|ke|kar|na|unga|ungi|enge)\b|सोच/i;
const BUSY_RE =
  /\b(?:i'?m|i am|am|abhi|main|mai)\s+(?:a bit |very |bahut )?(?:busy|in a meeting|driving|travelling|traveling)\b|\bbusy (?:right now|now|hoon|hu|hun|abhi|today)\b|\btalk (?:to you )?later\b|\bcall (?:me )?later\b|\bbaad mein baat\b|\bbaad me baat\b|\babhi busy\b|व्यस्त|बिज़ी हूँ/i;
const HUMAN_RE =
  /\btalk (?:to|with) (?:a |an |some |your |the )?(?:someone|somebody|person|human|real person|expert|agent|team|executive|representative|manager)\b|\bspeak (?:to|with) (?:a |an |some |your )?(?:someone|somebody|person|human|expert|agent|team)\b|\bconnect me\b|^call me\b|\bcall me(?: please| now| back)?[\s.!]*$|\bgive me a call\b|\bcan (?:you|someone|somebody) (?:please )?call\b|\bi want (?:a |to talk to a )?(?:person|human)\b|\b(?:insaan|insan|kisi|expert|human|aadmi|banda|bande) se baat\b|\bkisi insaan\b|\bcall (?:karo|kar do|kijiye|kariye)\b|\bphone (?:karo|kar do|kijiye)\b|\bbaat (?:karni hai|karwao|karwa do|karna hai)\b|^(?:agent|human|person|expert|support)[\s.!]*$|इंसान से बात|किसी से बात|एक्सपर्ट से बात|कॉल करो|कॉल कीजिए/i;
const FREELANCER_RE =
  /\b(?:i'?m|i am|im|main|mai|me)\s+(?:a\s+|an\s+)?(?:freelancer|freelance\s+\w+)\b|\bfreelancer (?:hoon|hu|hun|hai|here)\b|\bdo you have (?:any )?(?:work|projects?|jobs?)(?: for me)?\b|\bany (?:work|projects?|jobs?) for me\b|\blooking for (?:work|projects|a job|jobs|freelance)\b|\bneed (?:work|projects|a job)\b|^(?:mujhe )?kaam (?:chahiye|do|milega|hai kya)[\s.!?]*$|\bwork (?:chahiye|milega)\b|\bjoin as (?:an )?expert\b|\bbecome an expert\b|\bregister as (?:an )?expert\b|\bare you hiring\b|फ्रीलांसर हूँ/i;
const GREETING_RE = /^(?:hi+|hello+|hey+|hii+|helo|hlo|namaste|namaskar|namaskaram|good (?:morning|afternoon|evening)|hola|yo|hey there|hi there|hello there|नमस्ते|नमस्कार|हाय|हेलो)[\s!.,🙏👋]*$/iu;
const MENU_RE = /^(?:menu|main menu|मेन्यू)[\s!.]*$/i;

// ---------------------------------------------------------------- price / discount / about / proposal

const PRICE_RE =
  /\b(?:how much|price|prices|pricing|cost|costs|charges?|rates?|fees?|quotation|quote|kitna|kitne|kitni|kharcha|kharch)\b|कितना|कितने|कीमत|दाम|खर्च|चार्ज|रेट/i;
const TIME_NOT_PRICE_RE = /\b(?:how much|kitna|kitne|kitni)\s+(?:time|din|days?|weeks?|samay|waqt|der)\b|कितना समय|कितने दिन/i;
const DISCOUNT_RE =
  /\b(?:for less|less price|lower (?:price|cost)|reduce|discount|cheaper|cheap(?:er)? (?:karo|kar do)|kam (?:karo|kar do|kariye|kijiye|ho sakta|hoga|mein|me|kar sakte|krdo|kardo)|thoda kam|price kam|sasta|saste|mehenga|mehnga|mahanga|too expensive|expensive|too much|zyada hai|jyada hai|bahut zyada|negotiat\w*|best price|final price|last price|kuch kam)\b|कम करो|कम कीजिए|सस्ता|महंगा|डिस्काउंट/i;
const ONLY_BUDGET_RE = /\b(?:only|sirf|bas|just|max|maximum|itna hi|isse zyada nahi)\b/i;
const ABOUT_RE = /\bwhat(?:'s| is) catalance\b|\babout catalance\b|\bcatalance (?:kya|kya hai)\b|\btell me (?:about|more about) (?:you|your company|catalance)\b|\bis (?:this|it|catalance) safe\b|\bsafe hai\b|कैटालेंस क्या|सुरक्षित है/i;
const PROPOSAL_LINK_RE =
  /\b(?:send|share|mail|email|bhej|bhejo|bhejiye|bhejdo|bhej do)\b.*\b(?:details?|proposal|pdf|quotation|quote)\b|\b(?:pdf|email|mail) (?:pe|par|on|me|mein)\b|\bon (?:email|mail)\b|\bproposal (?:link|dikhao|bhejo)\b|पीडीएफ|ईमेल पर/i;

// ---------------------------------------------------------------- tricky questions (spec "Tricky questions" + fixed answers)
// `statement`: matches even when the text is not phrased as a question. Order matters (specific first).
export const TRUST_RULES = Object.freeze([
  { key: "trust.cheaper_elsewhere", statement: true, re: /\b(?:other|another|dusre|baaki|bahar)\b.*\b(?:sites?|platforms?|fiverr|upwork|freelancers?|agency|agencies|log)\b.*\b(?:cheap|cheaper|sasta|saste|kam|less)\b|\b(?:fiverr|upwork)\b.*\b(?:cheap|cheaper|sasta|kam)\b|\bfreelancers? (?:are|is) cheaper\b|\b(?:cheaper|sasta) (?:elsewhere|outside|bahar)\b/i },
  { key: "trust.why_cheap", statement: true, re: /\b(?:why|kyu|kyun|itna|so)\b.*\b(?:cheap|sasta|so low|kam price)\b|\b(?:cheap|sasta)\b.*\b(?:good|achha|accha|quality|theek)\b/i },
  { key: "trust.no_expert", re: /\b(?:no|koi)\s+(?:expert|developer|designer|one)\s+(?:accepts?|accept nahi|nahi (?:karta|mila|aaya)|available|takes?)\b|\bnobody accepts?\b|\bwhat if no (?:expert|one)\b|\bkoi expert nahi\b/i },
  { key: "trust.experts_before_pay", re: /\b(?:see|view|dekh\w*|meet|choose|chun\w*)\b.*\b(?:experts?|developers?|designers?)\b.*\b(?:before|pehle)\b|\b(?:before|pehle)\b.*\b(?:pay|payment)\b.*\b(?:see|dekh\w*)\b.*\bexperts?\b/i },
  { key: "trust.pay_before", re: /\b(?:why|kyu|kyun|kyon)\b.*\b(?:pay|payment|paisa|paise|advance)\b|\b(?:pay|payment)\b.*\b(?:before|in advance|upfront)\b.*\b(?:work|kaam)\b|\badvance (?:kyu|kyun|why)\b|पहले पैसे क्यों/i },
  { key: "trust.pay_after", re: /\b(?:pay|payment|paise?|paisa)\b.*\b(?:after|baad)\b.*\b(?:work|kaam|done|complete|ho jaye|hone)\b|\b(?:kaam|work) (?:ke baad|after)\b.*\b(?:pay|payment|paise)\b|बाद में पेमेंट/i },
  { key: "trust.cash_emi", re: /\b(?:cash|emi|installments?|kisht|kishton|nakad|cheque)\b|ईएमआई|नकद|किस्त/i },
  { key: "trust.scam", statement: true, re: /\b(?:scam|fraud|fake|genuine|legit|cheat|cheating|dhokha|bharosa|vishwas|thag\w*)\b|\bhow (?:can|do) i trust\b|\btrust (?:you|u|this|catalance)\b|धोखा|भरोसा|फ्रॉड|विश्वास/i },
  { key: "trust.expert_disappears", re: /\b(?:expert|developer|designer|he|she|they)\b.*\b(?:stops?|disappears?|runs? away|vanish\w*|ghost\w*|leaves?|quits?|bhaag\w*|gayab|chhod\w*)\b|गायब/i },
  { key: "trust.direct_deal", re: /\b(?:expert'?s?|developer'?s?|his|her|their)\s+(?:number|contact|phone)\b|\bdeal directly\b|\bdirect(?:ly)? (?:deal|contact|baat|pay)\b|\bdirectly (?:talk|pay)\b|सीधे/i },
  { key: "trust.past_work", re: /\b(?:past|previous|your|aapka|pichla|old)\s+(?:work|projects?|portfolio|kaam)\b|\bportfolio\b|\bsamples?\b|\bexamples of your work\b|\b(?:kaam|work) dikhao\b|पिछला काम/i },
  { key: "trust.ownership", re: /\b(?:who|kiska|kiski|kaun)\b.*\b(?:own|owns|owner|malik)\b|\b(?:website|files?|code|logins?)\b.*\b(?:own|owner|mera hoga|meri hogi|kiska hoga)\b|\bownership\b|\bhand ?over\b|किसका होगा/i },
  { key: "trust.domain_hosting", re: /\b(?:domain|hosting)\b|डोमेन|होस्टिंग/i },
  { key: "trust.changes", re: /\b(?:how many|kitne|kitni)\b.*\b(?:changes|revisions?|edits?|corrections?|badlav)\b|\b(?:changes|revisions?)\b.*\b(?:how many|kitne|allowed|included|free)\b|\brevisions?\b|बदलाव/i },
  { key: "trust.fast", statement: true, re: /\b(?:in|within|by|mein|me)\s*(?:1|2|3|one|two|three|ek|do|teen)\s*(?:or|ya|-|to)?\s*(?:2|3|4|two|three|four|do|teen|char)?\s*(?:days?|din)\b|\b(?:by|till) tomorrow\b|\bkal tak\b|\burgent(?:ly)?\b|\basap\b|\bjaldi (?:chahiye|bana|ho|de|do)\b|\bexpress delivery\b|\bfast delivery\b/i },
  { key: "trust.deadline", re: /\b(?:miss|late|delay|der)\b.*\b(?:deadline|date|time)\b|\b(?:deadline|on time|time par)\b.*\b(?:miss|nahi|not)\b|\bwhat if (?:it'?s|you are|you're) late\b/i },
  { key: "trust.privacy", re: /\b(?:share|leak|copy|chura|steal|misuse)\b.*\b(?:idea|details?|data|information|info)\b|\b(?:idea|details?|data)\b.*\b(?:safe|private|secure|leak|copy)\b|\bprivacy\b|\bconfidential\b|\bnda\b|आइडिया/i },
  { key: "trust.location", re: /\bwhere are you (?:based|located|from)\b|\b(?:your|aapka) (?:office|address|location)\b|\bcan i visit\b|\boffice (?:kahan|kaha|where)\b|\bkahan (?:se ho|hai aap|ho)\b|\bkaha se ho\b|ऑफिस कहाँ|कहाँ से/i },
  { key: "trust.bot", re: /\b(?:are you|r u|ru|kya aap|kya tum|aap|tum)\s+(?:a |an )?(?:bot|robot|ai|machine|real|human|insaan)\b|\bbot ho\b|\b(?:bot|robot) hai\b|बॉट|रोबोट/i },
  { key: "trust.improve_site", statement: true, re: /\b(?:already|pehle se|existing)\b.*\b(?:website|site)\b.*\b(?:improve|better|redesign|revamp|upgrade|sudhar|change|update)\b|\b(?:improve|redesign|revamp|upgrade|sudhar\w*)\b.*\b(?:my|meri|existing|current|purani|old)\s+(?:website|site)\b/i },
  { key: "trust.quality", re: /\bquality\b|how (?:do|will|can) i know.*\bgood\b|क्वालिटी/i },
  { key: "trust.gst", re: /\bgst\b|\btax\b|\binvoice\b|\bbill\b|जीएसटी|बिल/i },
  { key: "trust.call_first", re: /\b(?:call|phone)\b.*\b(?:first|pehle|before)\b|\btalk on (?:a )?call\b|\bcall (?:pe|par) baat\b|\bcall kar sakte\b|\bcan (?:we|i) (?:have a |do a )?call\b|\bphone pe baat\b/i },
  { key: "trust.reviews", re: /\b(?:reviews?|testimonials?|ratings?)\b|\bclients kya\b|रिव्यू/i },
  { key: "trust.partner", statement: true, re: /\b(?:ask|discuss|check|talk|consult|baat|puch\w*|pooch\w*)\b.*\b(?:partner|family|wife|husband|father|dad|papa|brother|boss|co-?founder|ghar)\b|\b(?:partner|family|papa|ghar) (?:se|ko) (?:puch|pooch|baat)\w*|पार्टनर|परिवार/i },
  { key: "fixed.no_expert", re: /\bno expert\b.*\brefund\b/i },
  { key: "fixed.refund", re: /\b(?:refund|money back|paisa wapas|paise wapas|wapas milega|return my money)\b|रिफंड|रिफ़ंड|पैसे वापस/i },
  { key: "fixed.login", re: /\b(?:login|log in|sign ?in|sign ?up|signup|password|register|account)\b/i },
  { key: "fixed.hours", re: /\b(?:working|office|business|opening) hours\b|\btimings?\b|\bwhat time\b.*\b(?:open|available)\b|\bkab tak (?:available|khula)\b/i },
  { key: "fixed.who", re: /\bwho (?:are you|is this|owns catalance|runs catalance|is behind)\b|\b(?:aap|tum) kaun\b|\bkaun (?:ho|hai aap|hain aap)\b|\bwho owns\b|\bcompany kiski\b|आप कौन/i },
]);

/** Fixed/trust answer key for a lead question, or null. `questionLike` false limits it to statement rules. */
export const matchTrustKey = (text, { questionLike = true } = {}) => {
  const raw = String(text ?? "");
  for (const rule of TRUST_RULES) {
    if (!questionLike && !rule.statement) continue;
    if (rule.re.test(raw)) return rule.key;
  }
  return null;
};

// ---------------------------------------------------------------- field extraction (rules)

const SERVICE_PATTERNS = [
  // round 9: + "sell sarees online" (lib/service-aliases.js SELLS_ONLINE_RE), whatever is sold.
  ["store", new RegExp(`${SELLS_ONLINE_RE.source}|${/\b(?:shopify|woo ?commerce|online (?:store|shop|dukaan|dukan)|e-?commerce|ecommerce|sell (?:products|online|my products|clothes|items)|selling online|products? bech\w*|saman bech\w*|online bech\w*|store)\b|ऑनलाइन स्टोर|ऑनलाइन दुकान/.source}`, "iu")],
  ["fix", /\b(?:fix|broken|not working|band ho gayi|error|bug|repair|maintenance|website (?:slow|down|hack\w*)|theek karna|theek karwana|sahi karna|chal nahi rahi)\b|ठीक करना|खराब/i],
  ["chatbot", /\b(?:chat ?bot|whatsapp bot|ai bot|ai agent|auto(?:mated)? replies)\b|चैटबॉट/i],
  ["voice_agent", /\b(?:voice agent|voice ?bot|ai call\w*|calling agent|calling bot|ivr|voice assistant|phone agent)\b|वॉइस एजेंट/i],
  ["ai_automation", /\b(?:ai automation|automate|automation|automations|workflow|zapier|n8n)\b|ऑटोमेशन/i],
  ["crm_erp", /\b(?:crm|erp|lead management|sales pipeline|zoho|salesforce|hubspot|odoo)\b/i],
  ["software", /\b(?:software|saas|management system|billing system|inventory system|desktop app)\b|सॉफ़्टवेयर|सॉफ्टवेयर/i],
  ["customer_support", /\b(?:customer support|customer service|customer care|support team|call cent(?:er|re)|help ?desk|support executives?)\b|कस्टमर सपोर्ट/i],
  ["lead_generation", /\b(?:lead generation|lead gen|generate leads|more leads|get leads|leads chahiye|b2b leads|cold call\w*|cold email\w*|outbound)\b|लीड जनरेशन/i],
  ["ugc", /\b(?:ugc|user[- ]generated content)\b/i],
  ["influencer", /\b(?:influencers?|influencer marketing|creator collab\w*)\b|इन्फ्लुएंसर|इन्फ़्लुएंसर/i],
  ["cgi_video", /\b(?:cgi|vfx|3d animation|3d video|animated video|animation)\b/i],
  ["modeling_3d", /\b(?:3d model\w*|3d design|3d render\w*|product render\w*|blender|3d printing)\b|3D मॉडल/i],
  ["video", /\b(?:video|videos|video editing|videography|video shoot|reels?|reel editing|shorts|youtube shorts)\b|वीडियो|रील्स?/i],
  ["writing", /\b(?:content writ\w*|copywrit\w*|blogs?|blog posts?|articles?|website (?:content|text|copy)|product descriptions?|script writ\w*|captions?)\b|कंटेंट राइटिंग|ब्लॉग/i],
  ["creative_design", /\b(?:graphic design\w*|posters?|flyers?|banners?|brochures?|creatives|menu card|packaging design|thumbnails?|infographics?)\b|पोस्टर|ब्रोशर/i],
  ["website", /\b(?:website|web site|webpage|web page|landing page|site|portal|web app|wordpress)\b|वेबसाइट|साइट/i],
  ["app", /\b(?:app|apps|android|ios|iphone app|mobile app|application|play ?store)\b|ऐप|एप/i],
  ["seo", /\b(?:seo|google ranking|rank (?:on|in) google|google (?:pe|par|me|mein) (?:upar|top|aana|aaye)|search ranking|google my business|google business profile|gmb)\b|गूगल पर ऊपर/i],
  ["social", /\b(?:social media|instagram|insta|facebook page|fb page|posts|youtube channel|linkedin page|content calendar)\b|सोशल मीडिया|इंस्टाग्राम/i],
  ["ads", /\b(?:ads|advertis\w*|meta ads|google ads|facebook ads|instagram ads|ppc|adwords|paid promotion|promotion|campaigns?|marketing campaign|performance marketing|paid marketing)\b|विज्ञापन|एड्स/i],
  ["logo", /\b(?:logo|logos|branding|brand kit|brand identity|visiting card|business card)\b|लोगो|ब्रांडिंग/i],
];

const BUSINESS_PATTERNS = [
  ["restaurant", ["cloud kitchen", "sweet shop", "juice bar", "fast food", "restaurant", "cafe", "café", "dhaba", "bakery", "food truck", "canteen", "pizzeria", "pizza", "biryani", "tiffin", "catering", "kitchen", "hotel", "रेस्टोरेंट", "कैफ़े", "कैफे", "ढाबा", "होटल"]],
  ["clothing", ["clothing store", "clothing brand", "clothes shop", "ethnic wear", "clothing", "clothes", "boutique", "fashion", "apparel", "saree", "sarees", "kurti", "kurtis", "garments", "t-shirts", "tshirts", "कपड़े", "कपड़ों", "बुटीक"]],
  ["clinic", ["dental clinic", "skin clinic", "eye clinic", "physiotherapy", "physio", "clinic", "dentist", "dental", "doctor", "hospital", "ayurvedic", "homeopathy", "diagnostic", "pathology", "क्लिनिक", "डॉक्टर", "अस्पताल"]],
  ["real_estate", ["real estate", "property dealer", "property", "properties", "builder", "builders", "broker", "realtor", "flats", "plots", "प्रॉपर्टी", "रियल एस्टेट"]],
  ["coaching", ["coaching centre", "coaching center", "coaching", "classes", "tuition", "tuitions", "institute", "academy", "school", "tutor", "training centre", "कोचिंग", "ट्यूशन"]],
  ["salon_gym", ["beauty parlour", "beauty parlor", "salon", "parlour", "parlor", "spa", "gym", "fitness", "yoga studio", "yoga", "barber", "makeup artist", "सैलून", "पार्लर", "जिम"]],
  ["b2b", ["b2b", "manufacturer", "manufacturing", "wholesale", "wholesaler", "distributor", "supplier", "exporter", "factory", "industrial", "trading company"]],
  ["shop", ["grocery", "kirana", "electronics shop", "mobile shop", "jewellery", "jewelry", "furniture", "hardware", "stationery", "pharmacy", "medical store", "dukaan", "dukan", "shop", "दुकान"]],
  ["services", ["travel agency", "event management", "wedding planner", "interior designer", "interior design", "photographer", "photography", "consultant", "consultancy", "agency", "lawyer", "ca firm", "chartered accountant", "cleaning", "plumber", "electrician", "car rental", "transport", "logistics", "services"]],
];

const CITIES = [
  "New Delhi", "Delhi", "Navi Mumbai", "Mumbai", "Bombay", "Bengaluru", "Bangalore", "Hyderabad", "Chennai", "Kolkata", "Pune", "Ahmedabad", "Jaipur",
  "Surat", "Lucknow", "Kanpur", "Nagpur", "Indore", "Thane", "Bhopal", "Visakhapatnam", "Patna", "Vadodara", "Ghaziabad", "Ludhiana", "Agra",
  "Nashik", "Faridabad", "Meerut", "Rajkot", "Varanasi", "Srinagar", "Amritsar", "Noida", "Greater Noida", "Gurgaon", "Gurugram", "Chandigarh",
  "Kochi", "Coimbatore", "Mysore", "Mysuru", "Goa", "Dehradun", "Ranchi", "Raipur", "Guwahati", "Bhubaneswar", "Jodhpur", "Udaipur", "Kota",
  "Ajmer", "Mohali", "Gwalior", "Jabalpur", "Allahabad", "Prayagraj", "Madurai", "Vijayawada", "Mangalore", "Thiruvananthapuram", "Trivandrum",
  "Shimla", "Rishikesh", "Haridwar", "Aurangabad", "Jalandhar", "Panipat", "Sonipat", "Rohtak", "Karnal", "Bareilly", "Aligarh", "Moradabad",
  "Gorakhpur", "Jammu", "Siliguri", "Dhanbad", "Jamshedpur", "Cuttack", "Hubli", "Belgaum", "Nellore", "Tirupati", "Salem", "Trichy",
  "Okhla", "Dwarka", "Rohini", "Saket", "Andheri", "Bandra", "Whitefield", "Koramangala",
];
const CITY_HI = { "दिल्ली": "Delhi", "नई दिल्ली": "New Delhi", "मुंबई": "Mumbai", "बेंगलुरु": "Bengaluru", "हैदराबाद": "Hyderabad", "चेन्नई": "Chennai", "कोलकाता": "Kolkata", "पुणे": "Pune", "जयपुर": "Jaipur", "लखनऊ": "Lucknow", "नोएडा": "Noida", "गुड़गांव": "Gurgaon", "गुरुग्राम": "Gurugram", "इंदौर": "Indore", "भोपाल": "Bhopal", "पटना": "Patna", "चंडीगढ़": "Chandigarh", "अहमदाबाद": "Ahmedabad", "सूरत": "Surat", "आगरा": "Agra", "वाराणसी": "Varanasi", "कानपुर": "Kanpur", "नागपुर": "Nagpur", "देहरादून": "Dehradun" };

const BUSINESS_NOUNS =
  "cafe|café|restaurant|shop|store|boutique|clinic|salon|gym|studio|bakery|dhaba|hotel|brand|company|business|startup|academy|institute|agency|firm|kitchen|parlour|parlor|showroom|centre|center|classes|coaching|dukaan|dukan|label";
const NAME_STOP = new Set(
  "in at from for and with near the a an is are was my our we i to of on by called named which that who it its need needs want wants website app logo seo ka ki ke hai mein me se aur ko liye wala wali chahiye banana banwana please also".split(" ")
);

const titleCaseIfLower = (s) => (s === s.toLowerCase() ? s.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s);

// Time and quantity words are never a business name ("Reels for my gym every month").
const TIME_START_RE =
  /^(?:(?:every|per|a|an|each|this|next|one|1|twice a|har|is|agle)\s+(?:day|days|week|weeks|month|months|year|years|din|hafte|hafta|mahine|mahina|saal)\b|(?:monthly|daily|weekly|yearly|annually|asap|soon|today|tomorrow|tonight|now|urgent|urgently|immediately|quickly|abhi|jaldi|jald|turant|aaj|kal|roz|rozana)\b|right\s+(?:now|away)\b)/i;
export const isTimePhrase = (value) => TIME_START_RE.test(String(value ?? "").trim());
// Lowercase words after "my shop" that describe it rather than name it ("my shop selling sarees").
const NOT_NAME_WORDS = new Set("online offline business services products items near nearby new old small big local".split(" "));
// Platforms and the things posted there end a name ("posts for my cafe Instagram", "my cafe page").
const NAME_END_WORDS = new Set(
  "instagram insta facebook fb meta google youtube linkedin whatsapp shopify woocommerce wordpress wix amazon flipkart zomato swiggy page pages account profile handle channel feed post posts reel reels ad ads video videos marketing promotion content".split(" ")
);

const extractBusinessName = (text) => {
  const raw = String(text ?? "");
  const quoted = raw.match(/["“'‘]([^"”'’]{2,40})["”'’]/);
  if (quoted && /[\p{L}]/u.test(quoted[1]) && !isTimePhrase(quoted[1])) return quoted[1].trim();
  const named = raw.match(/\b(?:called|named|name is|naam hai|brand(?: name)? is|business name is|company name is|shop name is)\s+([A-Za-z0-9][\w&'.-]*(?:\s+[A-Za-z0-9][\w&'.-]*){0,3})/i);
  const pickTokens = (chunk) => {
    const out = [];
    const tokens = chunk.split(/\s+/);
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      const clean = token.replace(/[,.!?;:]+$/, "");
      if (!clean || NAME_STOP.has(clean.toLowerCase()) || NAME_END_WORDS.has(clean.toLowerCase()) || CITIES.some((c) => c.toLowerCase() === clean.toLowerCase())) break;
      if (isTimePhrase(tokens.slice(i).join(" "))) break;
      out.push(clean);
      if (/[,.!?;:]$/.test(token) || out.length >= 4) break;
    }
    return out.join(" ");
  };
  if (named) {
    const name = pickTokens(named[1]);
    if (name.replace(/[^\p{L}\p{N}]/gu, "").length >= 2) return titleCaseIfLower(name);
  }
  const hindiOrder = raw.match(/\b([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3})\s+naam (?:hai|he)\b/);
  if (hindiOrder) return hindiOrder[1];
  const after = raw.match(new RegExp(`\\b(?:my|our|mera|meri|hamara|hamari|apna|apni)\\s+(?:[a-z]+\\s+)?(?:${BUSINESS_NOUNS})\\s+([A-Za-z0-9][^\\n]{1,60})`, "i"));
  if (after) {
    const name = pickTokens(after[1]);
    const capitalised = /^[A-Z0-9]/.test(name);
    // A lowercase name counts only when the name ends there: end of text, a comma/full stop or "in/at/from".
    const rest = after[1].slice(name.length);
    const endsThere = /^\s*(?:$|[,.!?;:]|(?:in|at|from|near)\b)/i.test(rest);
    const describes = name.split(" ").some((word) => NOT_NAME_WORDS.has(word.toLowerCase()) || /ing$/i.test(word));
    if (name && (capitalised || (endsThere && !describes))) {
      if (name.replace(/[^\p{L}\p{N}]/gu, "").length >= 3 && (capitalised || name.split(" ").length <= 3)) return titleCaseIfLower(name);
    }
  }
  return null;
};

const extractCity = (text) => {
  const raw = String(text ?? "");
  for (const [hi, en] of Object.entries(CITY_HI)) if (raw.includes(hi)) return en;
  for (const city of CITIES) if (new RegExp(`\\b${city.replace(/ /g, "\\s+")}\\b`, "i").test(raw)) return city;
  return null;
};

const findBusiness = (text) => {
  const lower = String(text ?? "").toLowerCase();
  let best = null;
  for (const [key, words] of BUSINESS_PATTERNS) {
    for (const word of words) {
      const re = /[\u0900-\u097F]/.test(word) ? new RegExp(word) : new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      const m = lower.match(re);
      if (m && (!best || word.length > best.text.length)) best = { key, text: word, index: m.index };
    }
  }
  return best;
};

// Paid promotion on a platform is ads, not page management: "Instagram ads", "ads on Facebook",
// "promote my new collection on Instagram", "boost posts", "run ads", "performance marketing".
const AD_PLATFORMS = "instagram|insta|facebook|fb|meta|google|youtube|linkedin|whatsapp|social media";
const ADS_PHRASE_RE = new RegExp(
  [
    `\\b(?:${AD_PLATFORMS})\\s+(?:ads?|advertis\\w*|ad campaigns?|campaigns?|promotions?|marketing ads?)\\b`,
    `\\b(?:ads?|advertis\\w*|campaigns?)\\s+(?:on|in|par|pe|for|via|through)\\s+(?:${AD_PLATFORMS})\\b`,
    `\\b(?:promote|promoting|advertise|advertising)\\b[^.?!\\n]{0,40}?\\b(?:on|via|through|par|pe|using)\\s+(?:${AD_PLATFORMS})\\b`,
    `\\bboost(?:ing|ed)?\\s+(?:my\\s+|our\\s+|the\\s+)?(?:instagram\\s+|insta\\s+|facebook\\s+|fb\\s+)?(?:posts?|reels?|page|videos?)\\b`,
    `\\brun(?:ning)?\\s+(?:some\\s+|paid\\s+)?(?:ads?|ad campaigns?|campaigns?)\\b`,
    `\\b(?:performance marketing|paid marketing|paid ads|paid promotion|lead ads|ppc|adwords|google ads|meta ads)\\b`,
  ].join("|"),
  "gi"
);
// What the lead already has is context, not a request: "SEO for my website", "Meta ads for my
// Shopify store", "a logo for my online store", "reels for my Instagram".
// ("manage my Instagram" asks for the work, so it is not context.)
const CONTEXT_RE =
  /(?<!\b(?:manage|handle|run|grow|maintain)\s+)\b(?:my|our|mera|meri|mere|hamara|hamari|hamare|apna|apni|apne|existing|current)\s+(?:(?!and\b|aur\b)[\w-]+\s+){0,2}?(?:online store|online shop|store|shop|dukaan|dukan|website|web site|site|webpage|app|page|channel|instagram|insta|profile|account|brand|business)\b|\balready have (?:a |an )?(?:website|site|app|store|logo|page)\b/gi;
// Asking for a second service needs a word that adds it ("website and logo", "also need SEO", "a logo too").
const ALSO_RE = /\b(?:and|also|plus|too|as well|along with|in addition|aur|bhi|saath|sath)\b|[+&,]|और|भी|साथ/i;
// Says the message adds to what was asked before ("also need a website", "and a logo too").
const ADD_ON_RE = /\b(?:also|too|as well|along with|in addition|additionally|bhi|saath|sath)\b|^\s*(?:and|aur|plus)\b|भी|साथ|^\s*और/i;
// The social media cue that makes reels part of managing a page ("posts and reels", "manage my Instagram").
const SOCIAL_CUE_RE =
  /\b(?:social media|content calendar|facebook page|fb page|instagram page|insta page|posts?|(?:manage|handle|run|grow|maintain)\s+(?:my |our )?(?:instagram|insta|social|page|facebook|fb|accounts?))\b|सोशल मीडिया/i;
const REELS_ONLY_RE = /\b(?:reels?|reel editing|shorts|youtube shorts)\b|रील्स?/i;
const VIDEO_WORD_RE = /\b(?:video|videos|video editing|videography|video shoot)\b|वीडियो/i;

const spansOf = (re, raw) => [...raw.matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
const inSpans = (index, spans) => spans.some(([start, end]) => index >= start && index < end);

const findServices = (text) => {
  const raw = String(text ?? "");
  const adSpans = spansOf(ADS_PHRASE_RE, raw);
  const contextSpans = spansOf(CONTEXT_RE, raw);
  // Text without the ad phrases, for the cues below ("promote on social media" is not social media work).
  let scan = raw;
  for (const [start, end] of [...adSpans].reverse()) scan = `${scan.slice(0, start)} ads ${scan.slice(end)}`;
  const hits = [];
  for (const [key, re] of SERVICE_PATTERNS) {
    let first = null;
    let firstRequest = null;
    for (const m of raw.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`))) {
      // Inside an ad phrase only "ads" counts (the platform and "posts"/"reels" are what is promoted).
      if (key !== "ads" && inSpans(m.index, adSpans)) continue;
      if (first === null) first = m.index;
      if (firstRequest === null && !inSpans(m.index, contextSpans)) firstRequest = m.index;
    }
    if (key === "ads" && adSpans.length) {
      first = Math.min(first ?? Infinity, adSpans[0][0]);
      firstRequest = Math.min(firstRequest ?? Infinity, adSpans[0][0]);
    }
    if (first !== null) hits.push({ key, index: firstRequest ?? first, context: firstRequest === null });
  }
  hits.sort((a, b) => a.index - b.index);
  const requested = hits.filter((h) => !h.context);
  const sellsOnline = /\b(?:shopify|woo ?commerce|online (?:store|shop|dukaan|dukan)|e-?commerce|ecommerce|sell\w*|bech\w*)\b|ऑनलाइन/i.test(raw);
  // What they already have only counts when nothing else is asked ("redesign my website" = website).
  // A website for an online store they have is a store ("a website for my Shopify store").
  let keys = (requested.length ? requested : hits).map((h) => h.key);
  if (requested.length && sellsOnline && keys[0] === "website" && hits.some((h) => h.key === "store" && h.context)) keys = ["store", ...keys.slice(1)];
  // A bare "store" only names the business when another service was asked for ("website for my clothing store").
  if (keys.includes("store") && keys.length > 1 && !sellsOnline) keys = keys.filter((k) => k !== "store");
  // "Shopify website" = store; "fix my website" = fix; "redesign my website" = website.
  if (keys.includes("store")) keys = keys.filter((k) => k !== "website");
  if (keys.includes("fix") && /\b(?:redesign|revamp|new look|naya)\b/i.test(raw)) keys = keys.filter((k) => k !== "fix");
  if (keys.includes("fix")) keys = keys.filter((k) => k !== "website");
  if (keys.includes("chatbot")) keys = keys.filter((k) => k !== "app" || /\b(?:mobile app|android|ios|iphone)\b/i.test(raw));
  if (keys.includes("app") && /\bweb app\b/i.test(raw) && !/\b(?:mobile app|android|ios|iphone)\b/i.test(raw)) keys = keys.filter((k) => k !== "app");
  // The other website services: the more specific one wins over the general word it contains.
  const has = (key) => keys.includes(key);
  const drop = (key) => {
    keys = keys.filter((k) => k !== key);
  };
  if (has("cgi_video") || has("ugc")) drop("video"); // "CGI video", "UGC videos"
  if (has("crm_erp")) drop("software"); // "CRM software"
  if (has("voice_agent")) drop("chatbot"); // "AI voice bot"
  if (has("software") && !/\b(?:mobile app|android|ios|iphone)\b/i.test(raw)) drop("app"); // "software application"
  if (has("writing") && /\bwebsite (?:content|text|copy)\b/i.test(raw)) drop("website"); // text for a site, not a site
  const explicitAds = /\b(?:ads|advertis\w*|ppc|meta ads|google ads)\b|विज्ञापन/i.test(raw);
  if ((has("influencer") || has("lead_generation") || has("ugc")) && !explicitAds) drop("ads"); // "influencer campaign"
  // Reels: video editing, unless the message is about running a page ("posts and reels", "manage my
  // Instagram"); one phrase never gives both.
  if (has("video") && REELS_ONLY_RE.test(scan) && !VIDEO_WORD_RE.test(scan)) {
    if (has("social") && SOCIAL_CUE_RE.test(scan)) drop("video");
    else drop("social");
  }
  const explicitSocial = /\b(?:social media|content calendar|facebook page|fb page|instagram page|(?:manage|handle|run|grow) (?:my |our )?(?:instagram|insta|social|page))\b|सोशल मीडिया/i.test(scan);
  if (["ugc", "influencer", "video", "cgi_video", "creative_design", "writing"].some(has) && !explicitSocial) drop("social"); // "reels", "blog posts"
  keys = [...new Set(keys)];
  // A second service only when the message adds it ("website and logo", "Instagram ads and posts").
  if (keys.length > 1 && !ALSO_RE.test(scan)) keys = keys.slice(0, 1);
  return keys;
};

// round 8 (B2): every service a message asks for, in the order written (sales keys, e.g. ["website", "social", "logo"]),
// for the WhatsApp bot's "several services in one message" (quote.js servicesAskedFor).
export const requestedServiceKeys = (text) => findServices(text);

/** True when the message adds a service to what was asked before ("also need a website", "and a logo too"). */
export const addsService = (text) => ADD_ON_RE.test(String(text ?? ""));

const TOPIC_RULES = [
  ["look", /\b(modern|classic|bold|minimal|minimalist|simple|elegant|premium|colou?rful)\b/i, ["website", "store"]],
  ["feel", /\b(modern|classic|fun|premium|elegant|minimal|bold)\b/i, ["logo"]],
  ["tone", /\b(fun|professional|premium|funny|serious|friendly)\b/i, ["social"]],
  ["goal", /\b(take (?:online )?orders|orders lena|online orders|bookings?|appointments?|enquiries|inquiries|leads|showcase|portfolio|show (?:my|our) work)\b/i, ["website"]],
  ["platforms", /\b(android and iphone|android \+ iphone|both android|android|iphone|ios)\b/i, ["app"]],
  ["social_platforms", /\b(instagram|facebook|youtube|linkedin)\b/i, ["social"]],
  ["existing", /\b(already have (?:a )?(?:website|logo)|no website|website nahi hai|have a logo|logo hai)\b/i, ["website"]],
  ["product_count", /\b(\d+\s*(?:products?|items?))\b/i, ["store"]],
];

/** Every detail rules can read from the message (no LLM). */
export const extractFields = (text, { brief = {}, pending = null } = {}) => {
  const raw = String(text ?? "");
  const fields = {};
  const services = findServices(raw);
  if (services.length) fields.services = services.slice(0, 2);
  if (services.length && addsService(raw)) fields.alsoWants = true;
  const business = findBusiness(raw);
  if (business) {
    fields.business = business.key;
    fields.businessText = business.text;
  }
  const businessNameValue = extractBusinessName(raw);
  if (businessNameValue) fields.businessName = businessNameValue;
  const city = extractCity(raw);
  if (city) fields.city = city;
  const url = extractUrl(raw);
  if (url) fields.websiteUrl = url;
  const budget = extractBudget(raw);
  if (budget) fields.budget = budget;
  const days = extractDays(raw);
  if (days) fields.wantsByDays = days;
  const name = raw.match(/\b(my name is|mera naam|mera nam|i am|i'm|this is)\s+([\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*){0,2})/iu);
  if (name) {
    const candidate = name[2].replace(/\s+(?:hai|he|here|and|from|se)\b.*$/i, "").trim();
    const explicit = /my name is|mera naam|mera nam/i.test(name[1]);
    // "I'm Priya" counts; "I'm busy" / "I'm a freelancer" / "this is great" don't (capital letter + name shape needed).
    const looksIntroduced = /^\p{Lu}/u.test(candidate) && !/^(?:a|an|the|not|very|so|just|looking|interested|busy|fine|ok|okay|good|great|here|from)\b/i.test(candidate) && looksLikeRealName(candidate);
    if (explicit ? !isGibberish(candidate) && candidate.length >= 2 : looksIntroduced) fields.name = candidate;
  }
  // A tapped service stays the main one, so its questions are the ones answered.
  const tapped = brief.serviceBy === "tap" && Array.isArray(brief.services) && brief.services.length;
  const service = ((tapped ? brief.services : fields.services || brief.services) || [])[0] || null;
  const topics = {};
  for (const [topic, re, forServices] of TOPIC_RULES) {
    if (service && !forServices.includes(service)) continue;
    if (!service && topic !== "look") continue;
    const m = raw.match(re);
    if (m) topics[topic] = m[1] || m[0];
  }
  if (Object.keys(topics).length) fields.topics = topics;
  if (services.length > 2) fields.notes = [`Also wants: ${services.slice(2).join(", ")}`];
  if (pending?.topic === "name") delete fields.name;
  return fields;
};

// ---------------------------------------------------------------- answer evaluation without an LLM

const FILLER_RE =
  /^(?:ok|okay|okk|k|kk|hmm+|hm+|yes|yeah|yep|no|nope|haan|han|ha|nahi|nhi|fine|good|nice|cool|great|thanks|thank you|thx|ty|done|alright|right|sure|acha|accha|achha|theek|thik|theek hai|thik hai|ji|hello|hi|hey|👍|🙏)[\s.!]*$/iu;
const NO_WEBSITE_RE = /\b(?:no|don'?t have (?:a|any)|dont have|do not have|not yet|nahi hai|nhi hai|abhi nahi)\b.*\b(?:website|site)?\b|website (?:nahi|nhi) hai|वेबसाइट नहीं/i;

const invalid = (reason) => ({ valid: false, value: null, optionIndex: null, reason });
const optionTitles = (pending) => (Array.isArray(pending?.options) ? pending.options : []).map((o) => (typeof o === "string" ? o : o?.title ?? ""));

const localAnswer = (raw, pending, fields) => {
  if (!pending) return null;
  const titles = optionTitles(pending);
  const index = matchOption(raw, titles);
  if (index !== null) return { valid: true, value: titles[index], optionIndex: index, reason: null };
  if (!raw.trim()) return invalid("empty");
  if (isGibberish(raw)) return invalid("gibberish");
  if (isNotSure(raw)) return invalid("not_sure");
  if (isQuestionLike(raw)) return invalid("question");
  const topic = pending.topic;
  if (topic === "website_url") {
    if (fields.websiteUrl) return { valid: true, value: fields.websiteUrl, optionIndex: null, reason: null };
    if (NO_WEBSITE_RE.test(raw)) return { valid: true, value: "No website yet", optionIndex: null, reason: null };
  }
  if (topic === "service" && fields.services?.length) return { valid: true, value: fields.services[0], optionIndex: null, reason: null };
  if (topic === "business" && fields.business) return { valid: true, value: fields.businessText || fields.business, optionIndex: null, reason: null };
  if (FILLER_RE.test(raw.trim())) return invalid("unclear");
  const letters = (raw.match(/\p{L}/gu) || []).length;
  if (topic === "name") return letters >= 2 && wordCount(raw) <= 6 ? { valid: true, value: clampText(raw, 60), optionIndex: null, reason: null } : invalid("unclear");
  if (topic === "business") return letters >= 3 ? { valid: true, value: clampText(raw, 60), optionIndex: null, reason: null } : invalid("unclear");
  // Option questions: an unmatched short text is not an answer; open questions take any real words.
  const enough = titles.length ? letters >= 5 && (wordCount(raw) >= 2 || letters >= 5) : letters >= 2;
  return enough ? { valid: true, value: clampText(raw, 120), optionIndex: null, reason: null } : invalid("unclear");
};

// ---------------------------------------------------------------- LLM output cleaning

const appearsIn = (value, raw) => {
  const v = normText(value);
  return Boolean(v) && normText(raw).includes(v);
};
const cleanString = (value, max) => (typeof value === "string" && value.trim() ? clampText(value, max) : null);

const sanitizeAiFields = (input, raw, service) => {
  const f = input && typeof input === "object" ? input : {};
  const out = {};
  const services = (Array.isArray(f.services) ? f.services : typeof f.services === "string" ? [f.services] : []).filter((s) => SERVICE_KEYS.includes(s));
  // One service unless the message adds a second ("website and logo"); "Instagram ads" is ads only.
  if (services.length) out.services = [...new Set(services)].slice(0, ALSO_RE.test(String(raw ?? "")) ? 2 : 1);
  const serviceText = cleanString(f.serviceText, 80);
  if (serviceText) out.serviceText = serviceText;
  if (BUSINESS_KEYS.includes(f.business)) out.business = f.business;
  const businessText = cleanString(f.businessText, 40);
  if (businessText) out.businessText = businessText.toLowerCase() === businessText ? businessText : businessText;
  const bn = cleanString(f.businessName, 60);
  if (bn && appearsIn(bn, raw) && !isTimePhrase(bn)) out.businessName = bn;
  const city = cleanString(f.city, 40);
  if (city && (appearsIn(city, raw) || Object.entries(CITY_HI).some(([hi, en]) => en === city && raw.includes(hi)))) out.city = city;
  const name = cleanString(f.name, 40);
  if (name && appearsIn(name, raw)) out.name = name;
  const hasMoneyWords = /\d|lakh|lac|hazaar|hazar|thousand|लाख|हज़ार|हजार/i.test(raw);
  const budget = Number(f.budget);
  if (hasMoneyWords && Number.isFinite(budget) && budget >= 500 && budget <= 100000000) out.budget = Math.round(budget);
  const days = Number(f.wantsByDays);
  if (/\d|tomorrow|kal|today|aaj|week|month|din|hafte|mahine|parso|कल|दिन/i.test(raw) && Number.isFinite(days) && days > 0 && days <= 730) out.wantsByDays = Math.round(days);
  const allowedTopics = new Set([...(COVERAGE[service] || []), ...Object.keys(TOPIC_HINTS)].filter((t) => !FORBIDDEN_TOPICS.includes(t)));
  if (f.topics && typeof f.topics === "object" && !Array.isArray(f.topics)) {
    const topics = {};
    for (const [k, v] of Object.entries(f.topics)) {
      const value = cleanString(typeof v === "object" && v ? v.a ?? v.value : v, 100);
      if (allowedTopics.has(k) && value && !isNotSure(value)) topics[k] = value;
    }
    if (Object.keys(topics).length) out.topics = topics;
  }
  const notes = (Array.isArray(f.notes) ? f.notes : []).map((n) => cleanString(n, 120)).filter(Boolean).slice(0, 10);
  if (notes.length) out.notes = notes;
  return out;
};

const mergeFields = (rules, ai, raw) => {
  const out = { ...ai, ...rules };
  // Rules win for services (spec fix 5: "Shopify" = store), business and link; the AI wins for names and
  // cities it found in the text, and fills whatever the rules missed.
  if (ai.businessName && appearsIn(ai.businessName, raw) && !isTimePhrase(ai.businessName)) out.businessName = ai.businessName;
  if (ai.city) out.city = ai.city;
  if (!rules.businessText && ai.businessText) out.businessText = ai.businessText;
  if (rules.budget) out.budget = rules.budget;
  else if (ai.budget) out.budget = ai.budget;
  if (rules.wantsByDays) out.wantsByDays = rules.wantsByDays;
  else if (ai.wantsByDays) out.wantsByDays = ai.wantsByDays;
  const topics = { ...(ai.topics || {}), ...(rules.topics || {}) };
  if (Object.keys(topics).length) out.topics = topics;
  else delete out.topics;
  const notes = [...(rules.notes || []), ...(ai.notes || [])].slice(0, 10);
  if (notes.length) out.notes = notes;
  else delete out.notes;
  for (const [k, v] of Object.entries(out)) if (v === undefined || v === null || v === "") delete out[k];
  return out;
};

const UNDERSTAND_SYSTEM = [
  "You read one WhatsApp message a lead sent to Catalance (businesses hire experts here for websites, online stores, website fixes, apps, software, SEO, social media, ads, logos and branding, chatbots, AI automation, voice agents, design, videos, CGI videos, 3D models, influencer and UGC marketing, writing, lead generation, customer support and CRM/ERP).",
  'Return JSON: {"intent": string, "answer": {"valid": boolean, "value": string|null, "optionIndex": number|null, "reason": string|null} | null, "fields": {...}, "question": string|null}',
  "answer (only when PENDING is given): valid=true only if the message really answers the pending question, even briefly or in its own words, in any language. Never valid: gibberish, \"not sure\"/\"don't know\"/\"you decide\"/\"nothing else\", a question back, a price question or unrelated text. value = the answer in a few plain English words. optionIndex = 0-based index of the option it picks, else null. reason when not valid: gibberish | not_sure | question | price_question | unrelated.",
  "fields: only what the message itself says, never guess. services: keys from SERVICES (main first; a second one only when the message clearly asks for it too, e.g. \"website and logo\"; Shopify, store or selling products = store; ads on Instagram/Facebook/Google, boosting posts or performance marketing = ads, not social; reels or shorts alone = video; what they already have, e.g. \"my Shopify store\" or \"for my website\", is not a service). business: a key from BUSINESSES; businessText: their own word for it (\"cafe\", \"dental clinic\"); businessName: the proper name of their business; city; websiteUrl; budget (rupees, only if they gave one); wantsByDays (only if they gave a deadline); name (their own name, only if they say it); topics: {topic: short answer} for any TOPICS the message answers; notes: other useful project details (short).",
  "intent: answer (answers the question or gives project details) | price (asks the price) | discount (wants it cheaper) | side_question (asks something else) | trust (doubts: scam, safety, refund, payment) | about (what is Catalance) | talk_to_human | later | think | busy | stop | not_interested | greeting | freelancer (wants work as an expert) | proposal_link | unclear.",
  "question: the lead's own question, if they asked one.",
].join("\n");

/** The service the questions are about: a tapped one stays main, else the message's, else the brief's. */
const mainServiceOf = (fields, brief = {}) => {
  const tapped = brief.serviceBy === "tap" && Array.isArray(brief.services) && brief.services.length;
  return ((tapped ? brief.services : fields?.services || brief.services) || [])[0] || null;
};

const recentHistory = (history) =>
  (Array.isArray(history) ? history : [])
    .slice(-4)
    .map((m) => `${m?.role === "assistant" ? "bot" : "lead"}: ${clampText(m?.content ?? m?.text ?? "", 200)}`)
    .filter((line) => line.length > 6);

// ---------------------------------------------------------------- the understander

export const createUnderstander = ({ llm = null, logger = console, model = null, timeoutMs = 6000 } = {}) => {
  const log = logger || console;

  const ruleIntent = (raw, { pending, fields }) => {
    if (STOP_RE.test(raw)) return { intent: "stop" };
    if (BUSY_RE.test(raw)) return { intent: "busy" };
    if (THINK_RE.test(raw)) return { intent: "think" };
    if (LATER_RE.test(raw)) return { intent: "later" };
    if (HUMAN_RE.test(raw) && !/\b(?:are you|r u|kya aap|kya tum)\b/i.test(raw)) return { intent: "talk_to_human" };
    if (FREELANCER_RE.test(raw) && !fields.services?.length) return { intent: "freelancer" };
    if (NOT_INTERESTED_RE.test(raw)) return { intent: "not_interested" };
    if (GREETING_RE.test(raw)) return { intent: "greeting" };
    if (MENU_RE.test(raw)) return { intent: "menu" };
    if (pending) {
      const index = matchOption(raw, optionTitles(pending));
      if (index !== null) return { intent: "answer", answerIndex: index };
    }
    const questionLike = isQuestionLike(raw);
    for (const key of ["trust.cheaper_elsewhere", "trust.why_cheap"]) {
      const rule = TRUST_RULES.find((r) => r.key === key);
      if (rule.re.test(raw)) return { intent: "trust", trustKey: key, question: raw };
    }
    if (DISCOUNT_RE.test(raw) || (fields.budget && ONLY_BUDGET_RE.test(raw) && !pending)) return { intent: "discount", question: questionLike ? raw : null };
    if (PROPOSAL_LINK_RE.test(raw)) return { intent: "proposal_link" };
    if (ABOUT_RE.test(raw)) return { intent: "about", question: raw };
    const trustKey = matchTrustKey(raw, { questionLike });
    if (trustKey) return { intent: "trust", trustKey, question: raw };
    if (PRICE_RE.test(raw) && !TIME_NOT_PRICE_RE.test(raw)) return { intent: "price", question: raw };
    if (!pending && (fields.services?.length || 0) >= 2) return { intent: "trust", trustKey: "trust.multi_service", question: null };
    if (!pending && NOT_INTERESTED_WEAK_RE.test(raw)) return { intent: "not_interested" };
    return null;
  };

  const finish = ({ intent, trustKey = null, answer = null, fields = {}, language, question = null, pending }) => {
    const out = {
      intent: INTENTS.includes(intent) ? intent : "unclear",
      trustKey: intent === "trust" ? trustKey : null,
      answer: pending ? answer || invalid("unclear") : null,
      fields,
      language,
      question: question ? clampText(question, 300) : null,
    };
    if (out.answer?.valid && pending?.topic) {
      const value = out.answer.value;
      if (pending.topic === "name") out.fields = { ...out.fields, name: value };
      else if (pending.topic === "business") out.fields = { businessText: value, ...out.fields, ...(out.fields.business ? {} : { business: "other" }) };
      else if (pending.topic === "service") out.fields = out.fields.services?.length ? out.fields : { ...out.fields, serviceText: value };
      else if (!FORBIDDEN_TOPICS.includes(pending.topic)) out.fields = { ...out.fields, topics: { ...(out.fields.topics || {}), [pending.topic]: value } };
    }
    return out;
  };

  const understand = async ({ text, lead = null, pending = null, stage = null, history = [] } = {}) => {
    const raw = String(text ?? "").trim();
    const language = detectLanguage(raw, lead?.language || "en");
    const brief = lead?.brief || {};
    try {
      if (!raw) return finish({ intent: "unclear", answer: invalid("empty"), language, pending });
      const ruleFields = extractFields(raw, { brief, pending });
      const rule = ruleIntent(raw, { pending, fields: ruleFields });

      if (rule) {
        let answer = null;
        if (pending) {
          if (rule.intent === "answer") {
            const titles = optionTitles(pending);
            answer = { valid: true, value: titles[rule.answerIndex], optionIndex: rule.answerIndex, reason: null };
          } else {
            answer = invalid(rule.intent === "price" || rule.intent === "discount" ? "price_question" : isQuestionLike(raw) ? "question" : "unrelated");
          }
        }
        return finish({ intent: rule.intent, trustKey: rule.trustKey, answer, fields: ruleFields, language, question: rule.question, pending });
      }

      const gib = isGibberish(raw);
      const notSure = isNotSure(raw);
      const questionLike = isQuestionLike(raw);
      if (gib) return finish({ intent: "unclear", answer: invalid("gibberish"), fields: {}, language, pending });
      if (pending && notSure) return finish({ intent: "answer", answer: invalid("not_sure"), fields: ruleFields, language, pending });

      const words = wordCount(raw);
      const wantAi = llm && (pending || words >= 3 || questionLike);
      let ai = null;
      if (wantAi) {
        const service = mainServiceOf(ruleFields, brief);
        const coverage = (COVERAGE[service] || COVERAGE.other).filter((t) => !FORBIDDEN_TOPICS.includes(t));
        const known = Object.fromEntries(
          Object.entries({
            services: brief.services,
            business: brief.businessText || brief.business,
            businessName: brief.businessName,
            city: brief.city,
            topics: brief.topics ? Object.fromEntries(Object.entries(brief.topics).map(([k, v]) => [k, v?.a ?? v])) : undefined,
          }).filter(([, v]) => v !== undefined && v !== null && v !== "")
        );
        ai = await askJsonWithin(
          llm,
          {
            system: UNDERSTAND_SYSTEM,
            user: {
              message: raw,
              PENDING: pending ? { topic: pending.topic, hint: TOPIC_HINTS[pending.topic] || null, question: pending.text || null, options: optionTitles(pending), kind: pending.kind || "question" } : null,
              stage,
              SERVICES: SERVICE_KEYS,
              BUSINESSES: BUSINESS_KEYS,
              TOPICS: Object.fromEntries(coverage.map((t) => [t, TOPIC_HINTS[t] || t])),
              known,
              recent: recentHistory(history),
            },
            maxTokens: 400,
            temperature: 0,
            model,
          },
          timeoutMs,
          log
        );
      }

      const primary = mainServiceOf(ruleFields, brief);
      const aiFields = ai ? sanitizeAiFields(ai.fields, raw, primary) : {};
      const fields = mergeFields(ruleFields, aiFields, raw);
      const hasDetails = ["services", "business", "businessName", "city", "websiteUrl", "topics", "budget"].some((k) => fields[k] !== undefined);

      // ---- answer to the pending question
      let answer = null;
      if (pending) {
        const local = localAnswer(raw, pending, fields);
        const aiAnswer = ai && ai.answer && typeof ai.answer === "object" ? ai.answer : null;
        // Rules have the last word on non-answers: filler ("ok"), too short, gibberish, "not sure", a question.
        const letters = (raw.match(/\p{L}/gu) || []).length;
        const hardInvalid =
          local && !local.valid && (["empty", "gibberish", "not_sure", "question"].includes(local.reason) || FILLER_RE.test(raw) || letters < 4);
        if (hardInvalid) answer = local;
        else if (aiAnswer && typeof aiAnswer.valid === "boolean") {
          const titles = optionTitles(pending);
          let optionIndex = Number.isInteger(aiAnswer.optionIndex) && aiAnswer.optionIndex >= 0 && aiAnswer.optionIndex < titles.length ? aiAnswer.optionIndex : null;
          if (local?.optionIndex !== null && local?.optionIndex !== undefined) optionIndex = local.optionIndex;
          const valid = aiAnswer.valid === true && !notSure && !questionLike;
          const reason = valid ? null : ANSWER_REASONS.includes(aiAnswer.reason) ? aiAnswer.reason : questionLike ? "question" : "unclear";
          answer = valid
            ? { valid: true, value: cleanString(aiAnswer.value, 120) || (optionIndex !== null ? titles[optionIndex] : clampText(raw, 120)), optionIndex, reason: null }
            : { valid: false, value: null, optionIndex: null, reason };
        } else {
          answer = local;
        }
      }

      // ---- intent
      let intent = ai && INTENTS.includes(ai.intent) ? ai.intent : null;
      if (!intent) {
        if (pending) intent = answer?.valid ? "answer" : questionLike ? "side_question" : answer?.reason === "not_sure" ? "answer" : "unclear";
        else intent = hasDetails ? "answer" : questionLike ? "side_question" : "unclear";
      }
      if (pending && answer?.valid) intent = intent === "price" || intent === "discount" || intent === "talk_to_human" ? intent : "answer";
      if (pending && !answer?.valid && intent === "answer" && answer?.reason === "question") intent = "side_question";
      if (pending && !answer?.valid && intent === "answer" && answer?.reason === "unrelated") intent = hasDetails ? "answer" : "unclear";
      if (intent === "freelancer" && fields.services?.length) intent = "answer";

      let trustKey = null;
      if (intent === "trust") trustKey = matchTrustKey(raw, { questionLike: true }) || null;
      const question = cleanString(ai?.question, 300) || (questionLike ? raw : null);
      return finish({ intent, trustKey, answer, fields, language, question: ["side_question", "trust", "price", "about", "discount"].includes(intent) ? question : null, pending });
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] understand failed:", error?.message || error);
      return finish({ intent: "unclear", answer: invalid("unclear"), fields: {}, language, pending });
    }
  };

  return { understand };
};
