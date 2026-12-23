// Shared constants of the WhatsApp sales flow (spec: ./SPEC.txt, contracts: ./CONTRACTS.md).
// Pure data, no imports: every part of the sales flow may import this file. Change it only by
// agreement (it is the contract between the parts).

// ------------------------------------------------------------------ switches
export const ENV = Object.freeze({
  ENABLED: "WHATSAPP_SALES_FLOW_ENABLED", // "true" turns the sales flow on (off by default)
  ALLOWLIST: "WHATSAPP_SALES_FLOW_ALLOWLIST", // comma separated numbers (last 10 digits); empty = everyone
  RAZORPAY_WEBHOOK_SECRET: "RAZORPAY_WEBHOOK_SECRET", // optional: enables POST /sales/pay/webhook
  META_WA_DATASET_ID: "META_WA_DATASET_ID", // optional: dataset for business-messaging events (falls back to META_PIXEL_ID)
});

// ------------------------------------------------------------------ lead stages (WhatsAppLead.stage)
export const STAGES = Object.freeze({
  HELLO: "hello", // step 1: which service
  BUSINESS: "business", // step 2: which business
  UNDERSTAND: "understand", // step 2b: 2 to 5 AI questions / recommendations
  INSPIRATION: "inspiration", // step 3: 3 links, "Which style do you like?"
  OPTIONS: "options", // step 4: recommended budget + Basic / Recommended
  NAME: "name", // "Whose name should the proposal be in?" (once, before step 5)
  PROPOSAL: "proposal", // step 5: proposal saved, pay link sent
  PAID: "paid", // step 6: 20% paid
  EXPERTS: "experts", // step 7: expert cards shown
  SENT: "sent", // requests sent, waiting for an expert
  ACCEPTED: "accepted", // at least one expert accepted, lead must pick
  HIRED: "hired", // expert hired, project running (sales flow done)
  STOPPED: "stopped", // freelancer intent / not interested / STOP
});
export const STAGE_ORDER = Object.freeze(["hello", "business", "understand", "inspiration", "options", "name", "proposal", "paid", "experts", "sent", "accepted", "hired"]);

// ------------------------------------------------------------------ services (step 1 list)
// key: sales-flow service key. platformKey: Project.serviceKey used on the website.
// priceService: the `service` value of the price-table rows for it.
// platformName: Project.serviceType. It must normalise to the same matcher service as platformKey
// (proposal-matching SERVICE_EQUIVALENCE_GROUPS); a sales title such as "Website" reads as a second
// service there, switches the matcher to agency mode and finds no experts.
export const SERVICES = Object.freeze([
  { key: "website", title: "Website", hi: "वेबसाइट", hinglish: "Website", platformKey: "website_uiux", platformName: "Website Development", priceService: "website" },
  { key: "store", title: "Online store", hi: "ऑनलाइन स्टोर", hinglish: "Online store", platformKey: "website_uiux", platformName: "Website Development", priceService: "store" },
  { key: "app", title: "App", hi: "ऐप", hinglish: "App", platformKey: "app_development", platformName: "App Development", priceService: "app" },
  { key: "seo", title: "SEO", hi: "SEO (Google पर ऊपर आना)", hinglish: "SEO", platformKey: "seo", platformName: "SEO", priceService: "seo" },
  { key: "social", title: "Social media", hi: "सोशल मीडिया", hinglish: "Social media", platformKey: "social_media_marketing_organic", platformName: "Social Media Marketing", priceService: "social" },
  { key: "ads", title: "Ads", hi: "विज्ञापन (Ads)", hinglish: "Ads", platformKey: "paid_advertising_performance", platformName: "Paid Advertising", priceService: "ads" },
  { key: "logo", title: "Logo", hi: "लोगो", hinglish: "Logo", platformKey: "branding", platformName: "Branding", priceService: "branding" },
  { key: "fix", title: "Website fix", hi: "वेबसाइट ठीक करना", hinglish: "Website fix", platformKey: "website_uiux", platformName: "Website Development", priceService: "fix" },
  { key: "other", title: "Something else", hi: "कुछ और", hinglish: "Kuch aur", platformKey: null, priceService: null },
]);
// Not in the step 1 list, but reachable from "Something else" / free text (price-table row exists).
export const EXTRA_SERVICES = Object.freeze([
  { key: "chatbot", title: "Chatbot", hi: "चैटबॉट", hinglish: "Chatbot", platformKey: "whatsapp_chatbot", platformName: "WhatsApp Chatbot", priceService: "automation" },
]);
export const ALL_SERVICES = Object.freeze([...SERVICES, ...EXTRA_SERVICES]);
export const SERVICE_KEYS = Object.freeze(ALL_SERVICES.map((s) => s.key));

// ------------------------------------------------------------------ businesses (step 2 list)
export const BUSINESSES = Object.freeze([
  { key: "restaurant", title: "Restaurant / Cafe", hi: "रेस्टोरेंट / कैफ़े", hinglish: "Restaurant / Cafe" },
  { key: "clothing", title: "Clothing", hi: "कपड़े", hinglish: "Clothing" },
  { key: "clinic", title: "Clinic", hi: "क्लिनिक", hinglish: "Clinic" },
  { key: "real_estate", title: "Real estate", hi: "रियल एस्टेट", hinglish: "Real estate" },
  { key: "coaching", title: "Coaching", hi: "कोचिंग", hinglish: "Coaching" },
  { key: "salon_gym", title: "Salon / Gym", hi: "सैलून / जिम", hinglish: "Salon / Gym" },
  { key: "b2b", title: "B2B", hi: "B2B (दूसरे बिज़नेस के लिए)", hinglish: "B2B" },
  { key: "shop", title: "Shop", hi: "दुकान", hinglish: "Shop" },
  { key: "services", title: "Services", hi: "सर्विस", hinglish: "Services" },
  { key: "other", title: "Other", hi: "कुछ और", hinglish: "Other" },
]);
export const BUSINESS_KEYS = Object.freeze(BUSINESSES.map((b) => b.key));

// ------------------------------------------------------------------ step 2b coverage (direction for the AI planner)
// The planner (planner.js) decides WHICH questions to ask and how to word them; these are the topics
// it should cover, in rough priority. It asks 2 to 5, skips what is known, never asks budget/timeline/tech.
export const COVERAGE = Object.freeze({
  website: ["goal", "customers", "look", "existing", "must_haves"],
  store: ["products", "product_count", "customers", "look", "payment_delivery"],
  app: ["app_purpose", "app_users", "platforms"],
  social: ["social_platforms", "customers", "tone", "posts_per_month"],
  seo: ["website_url", "area", "main_services"],
  ads: ["promote", "area", "ads_goal"],
  logo: ["business_name", "feel", "colours"],
  fix: ["website_url", "problem"],
  chatbot: ["bot_purpose", "bot_channel"],
  other: ["need"],
});
export const TOPIC_HINTS = Object.freeze({
  goal: "main goal of the website: enquiries, orders, bookings or showcase",
  customers: "who their customers are (local people, tourists, businesses, ...)",
  look: "the look they like: modern, classic or bold",
  existing: "whether they already have a website or a logo",
  must_haves: "must-have parts (recommend the most useful ones for their business, e.g. menu, WhatsApp orders, Google Maps for a cafe)",
  products: "what they sell",
  product_count: "roughly how many products",
  payment_delivery: "how they want payment and delivery to work",
  app_purpose: "what the app should do",
  app_users: "who will use the app",
  platforms: "Android, iPhone or both",
  social_platforms: "which platforms (Instagram, Facebook, YouTube, LinkedIn)",
  tone: "the look and tone of the posts",
  posts_per_month: "how many posts a month",
  website_url: "their website link",
  area: "the city or area to reach / rank in",
  main_services: "their main services or products to show up for",
  promote: "what to promote",
  ads_goal: "the goal: calls, WhatsApp chats or sales",
  business_name: "the business name",
  feel: "the feel: modern, classic, fun or premium",
  colours: "colours they like",
  problem: "what is wrong with the site or what needs changing",
  bot_purpose: "what the chatbot should do",
  bot_channel: "where the chatbot should work (WhatsApp, website)",
  need: "what work they need, in their words",
});
export const MIN_QUESTIONS = 2;
export const MAX_QUESTIONS = 5;
// Never ask about these (spec fixes 3 and "Budget: never ask for it ... Never ask for a timeline either").
export const FORBIDDEN_TOPICS = Object.freeze(["budget", "timeline", "deadline", "tech_stack", "anything_else"]);

// ------------------------------------------------------------------ prices (default admin table, rupees, + 18% GST)
// unit: "one_time" | "month". high: top of the range used for "Recommended"; openEnded: shown as "₹1 lakh+".
export const GST_RATE = 0.18;
export const DEFAULT_PRICE_ROWS = Object.freeze([
  { id: "web_landing", service: "website", scenario: "Landing page or 1 page site", low: 5000, high: 10000, unit: "one_time", time: "5 to 7 days" },
  { id: "web_business", service: "website", scenario: "Business website, 5 to 8 pages", low: 10000, high: 25000, unit: "one_time", time: "2 to 3 weeks" },
  { id: "web_redesign", service: "website", scenario: "Redesign of an existing site", low: 8000, high: 30000, unit: "one_time", time: "1 to 3 weeks" },
  { id: "web_premium", service: "website", scenario: "Premium or 3D website", low: 35000, high: 75000, unit: "one_time", time: "3 to 4 weeks" },
  { id: "web_portal", service: "website", scenario: "Portal or web app (logins, dashboard)", low: 60000, high: 100000, openEnded: true, unit: "one_time", time: "4 to 8 weeks" },
  { id: "store_basic", service: "store", scenario: "Shopify or WooCommerce, up to 50 products", low: 15000, high: 40000, unit: "one_time", time: "2 to 3 weeks" },
  { id: "store_custom", service: "store", scenario: "Custom store or food ordering system", low: 40000, high: 100000, openEnded: true, unit: "one_time", time: "4 to 6 weeks" },
  { id: "app_one", service: "app", scenario: "One platform (Android or iPhone)", low: 50000, high: 100000, unit: "one_time", time: "4 to 8 weeks" },
  { id: "app_both", service: "app", scenario: "Android + iPhone", low: 100000, high: 150000, openEnded: true, unit: "one_time", time: "6 to 10 weeks" },
  { id: "seo_local", service: "seo", scenario: "Local SEO and Google Business Profile", low: 5000, high: 10000, unit: "month", time: "Results in 2 to 3 months" },
  { id: "seo_full", service: "seo", scenario: "Full SEO (on page, off page, technical)", low: 8000, high: 25000, unit: "month", time: "Results in 3 to 6 months" },
  { id: "social_monthly", service: "social", scenario: "Posts and reels, monthly", low: 10000, high: 30000, unit: "month", time: "Starts in 3 days" },
  { id: "ads_mgmt", service: "ads", scenario: "Meta or Google ads management (ad spend extra)", low: 2000, high: 20000, unit: "month", time: "Live in 2 days" },
  { id: "brand_logo", service: "branding", scenario: "Logo", low: 2000, high: 10000, unit: "one_time", time: "3 to 7 days" },
  { id: "brand_kit", service: "branding", scenario: "Full brand kit (logo, colours, cards, social kit)", low: 15000, high: 40000, unit: "one_time", time: "1 to 2 weeks" },
  { id: "auto_chatbot", service: "automation", scenario: "WhatsApp or AI chatbot", low: 15000, high: 50000, unit: "one_time", time: "1 to 3 weeks" },
  { id: "fix_small", service: "fix", scenario: "Small fix or update", low: 2000, high: 5000, unit: "one_time", time: "Same or next day" },
  { id: "fix_maintenance", service: "fix", scenario: "Monthly maintenance", low: 3000, high: 8000, unit: "month", time: "Ongoing" },
]);

// ------------------------------------------------------------------ payment
export const INSTALLMENTS = Object.freeze([0.2, 0.4, 0.4]); // 20% to start, 40% after design, 40% at the end
export const HIGH_VALUE_THRESHOLD = 30000; // ₹30,000+: Talk to an expert first + automatic alert

// ------------------------------------------------------------------ Talk to an expert / hours
export const DEFAULT_TALK_TO_EXPERT_NUMBER = "918447788703"; // +91 84477 88703 (admin panel can change it)
export const BUSINESS_HOURS = Object.freeze({ tz: "Asia/Kolkata", days: [1, 2, 3, 4, 5, 6], startHour: 9, endHour: 21 }); // Mon–Sat 9am–9pm
export const QUIET_HOURS = Object.freeze({ tz: "Asia/Kolkata", startHour: 21, endHour: 9 }); // no follow-ups 9pm–9am

// ------------------------------------------------------------------ follow-ups / timers
export const FOLLOW_UP = Object.freeze({ maxPerStage: 2, firstAfterHours: [3, 6], secondAfterDays: [3, 4] });
export const NO_ACCEPT_UPDATE_HOURS = 24; // "Still finding the best fit…", send to the next matches, alert the team
export const NO_ACCEPT_REFUND_HOURS = 48; // tell the lead, start the 20% refund

// ------------------------------------------------------------------ admin settings keys (WhatsAppBotSetting.key)
export const SETTING_KEYS = Object.freeze({
  PRICE_TABLE: "price_table",
  TALK_TO_EXPERT: "talk_to_expert",
  LINKS: "links",
  FOLLOWUPS: "followups",
  REFUNDS: "refunds",
  COMPANY: "company",
  ADD_ONS: "add_ons",
  INSPIRATION: "inspiration",
  FLOW: "flow",
});

// ------------------------------------------------------------------ button ids (prefix "ws_", never "wa_")
// Format "ws_<action>[:<arg>[:<arg>]]". All titles must fit 20 characters (list rows 24).
export const BUTTON_PREFIX = "ws_";
export const BTN = Object.freeze({
  SERVICE: "svc", // ws_svc:<serviceKey>
  BUSINESS: "biz", // ws_biz:<businessKey>
  ANSWER: "ans", // ws_ans:<topic>:<optionIndex>
  STYLE: "style", // ws_style:<1|2|3>
  OPTION: "opt", // ws_opt:<basic|recommended|smaller|combo>
  NAME_OK: "nameok", // ws_nameok  (use the WhatsApp name)
  TALK: "talk", // ws_talk  (Talk to an expert)
  VIEW_PROPOSAL: "view", // ws_view  (View proposal → magic link to this proposal)
  RETRY_PAY: "retrypay", // ws_retrypay
  SEE_EXPERTS: "experts", // ws_experts
  SEND_REQUEST: "req", // ws_req:<freelancerId>
  SEND_TOP3: "top3", // ws_top3
  HIRE: "hire", // ws_hire:<proposalId>
  VIEW_PROJECT: "project", // ws_project
  CONTINUE: "cont", // ws_cont  (back to the step the lead was on)
  REMIND: "remind", // ws_remind:<evening|tomorrow|no>
  ADD_ON: "addon", // ws_addon:<yes|no>
  MENU: "menu", // ws_menu
});
export const buttonId = (action, ...args) => [`${BUTTON_PREFIX}${action}`, ...args.map((a) => String(a))].join(":");
export const parseSalesButtonId = (id) => {
  const raw = String(id || "").trim();
  if (!raw.startsWith(BUTTON_PREFIX)) return null;
  const [action, ...args] = raw.slice(BUTTON_PREFIX.length).split(":");
  return action ? { action, args } : null;
};

// ------------------------------------------------------------------ links
export const EXPERT_SIGNUP_PATH = "/signin/phone?role=freelancer&redirect=/freelancer/onboarding";
// No tab: the website picks the right one from the proposal status (draft before invites, pending after).
export const proposalPagePath = (projectId) => `/client/proposal?projectId=${encodeURIComponent(projectId)}&action=view`;
