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
// title: the service name exactly as the website's "choose a service" page shows it (client
// onboarding), used in the step 1 list and the proposal title. Sentences use the plain words in
// answers.js SERVICE_FORMS ("websites start at…").
// All 20 website services, in list order: WhatsApp lists hold 10 rows, so step 1 shows pages of
// SERVICE_PAGE_SIZE services plus a "More services" row; the last page ends with "Something else".
// Page 1 = the services the default price table covers (full flow up to the pay link) + the most asked.
// A service without price-table rows gets questions and inspiration, then Talk to an expert and a team
// alert ("needs a custom price") until the admin adds its rows.
// platformName = Project.serviceType; it must normalise to the same matcher service as platformKey
// (proposal-matching SERVICE_EQUIVALENCE_GROUPS / slug), e.g. "SEO" (not "SEO Optimization").
export const SERVICES = Object.freeze([
  { key: "website", title: "Website Development", hi: "वेबसाइट डेवलपमेंट", hinglish: "Website Development", platformKey: "website_uiux", platformName: "Website Development", priceService: "website" },
  { key: "app", title: "App Development", hi: "ऐप डेवलपमेंट", hinglish: "App Development", platformKey: "app_development", platformName: "App Development", priceService: "app" },
  { key: "seo", title: "SEO Optimization", hi: "SEO ऑप्टिमाइज़ेशन", hinglish: "SEO Optimization", platformKey: "seo", platformName: "SEO", priceService: "seo" },
  { key: "social", title: "Social Media Management", hi: "सोशल मीडिया मैनेजमेंट", hinglish: "Social Media Management", platformKey: "social_media_marketing_organic", platformName: "Social Media Marketing", priceService: "social" },
  { key: "ads", title: "Performance Marketing", hi: "परफ़ॉर्मेंस मार्केटिंग", hinglish: "Performance Marketing", platformKey: "paid_advertising_performance", platformName: "Performance Marketing", priceService: "ads" },
  { key: "logo", title: "Branding Kit", hi: "ब्रांडिंग किट", hinglish: "Branding Kit", platformKey: "branding", platformName: "Branding Kit", priceService: "branding" },
  { key: "chatbot", title: "WhatsApp Chat Bot", hi: "WhatsApp चैट बॉट", hinglish: "WhatsApp Chat Bot", platformKey: "whatsapp_chatbot", platformName: "WhatsApp Chatbot", priceService: "automation" },
  { key: "ai_automation", title: "AI Automation", hi: "AI ऑटोमेशन", hinglish: "AI Automation", platformKey: "ai_automation", platformName: "AI Automation", priceService: "ai_automation" },
  { key: "creative_design", title: "Creative & Design", hi: "क्रिएटिव और डिज़ाइन", hinglish: "Creative & Design", platformKey: "creative_design", platformName: "Creative & Design", priceService: "creative_design" },
  // page 2
  { key: "software", title: "Software Development", hi: "सॉफ़्टवेयर डेवलपमेंट", hinglish: "Software Development", platformKey: "software_development", platformName: "Software Development", priceService: "software" },
  { key: "lead_generation", title: "Lead Generation", hi: "लीड जनरेशन", hinglish: "Lead Generation", platformKey: "lead_generation", platformName: "Lead Generation", priceService: "lead_generation" },
  { key: "video", title: "Video Services", hi: "वीडियो सर्विस", hinglish: "Video Services", platformKey: "video_services", platformName: "Video Services", priceService: "video" },
  { key: "cgi_video", title: "CGI Videos", hi: "CGI वीडियो", hinglish: "CGI Videos", platformKey: "cgi_video_services", platformName: "CGI Videos", priceService: "cgi_video" },
  { key: "modeling_3d", title: "3D Modeling", hi: "3D मॉडलिंग", hinglish: "3D Modeling", platformKey: "modeling_3d", platformName: "3D Modeling", priceService: "modeling_3d" },
  { key: "influencer", title: "Influencer Marketing", hi: "इन्फ़्लुएंसर मार्केटिंग", hinglish: "Influencer Marketing", platformKey: "influencer_marketing", platformName: "Influencer Marketing", priceService: "influencer" },
  { key: "ugc", title: "UGC Marketing", hi: "UGC मार्केटिंग", hinglish: "UGC Marketing", platformKey: "ugc_marketing", platformName: "UGC Marketing", priceService: "ugc" },
  { key: "writing", title: "Writing & Content", hi: "राइटिंग और कंटेंट", hinglish: "Writing & Content", platformKey: "writing_content", platformName: "Writing & Content", priceService: "writing" },
  { key: "customer_support", title: "Customer Support", hi: "कस्टमर सपोर्ट", hinglish: "Customer Support", platformKey: "customer_support", platformName: "Customer Support", priceService: "customer_support" },
  // page 3
  { key: "crm_erp", title: "CRM & ERP Solutions", hi: "CRM और ERP सॉल्यूशन", hinglish: "CRM & ERP Solutions", platformKey: "crm_erp_integrated_solutions", platformName: "CRM & ERP Solutions", priceService: "crm_erp" },
  { key: "voice_agent", title: "Voice Agent", hi: "वॉइस एजेंट", hinglish: "Voice Agent", platformKey: "voice_agent", platformName: "Voice Agent", priceService: "voice_agent" },
  { key: "other", title: "Something else", hi: "कुछ और", hinglish: "Kuch aur", platformKey: null, priceService: null },
]);
export const SERVICE_PAGE_SIZE = 9; // services per list page (+ "More services" = 10 rows, the WhatsApp maximum)
// No inspiration links for these (the look is not the point); the flow goes straight on to the price.
export const NO_INSPIRATION_SERVICES = Object.freeze(["lead_generation", "customer_support", "crm_erp", "ai_automation", "voice_agent"]);
// Not in the step 1 list (the website has them under Website Development), but the AI still picks
// them from what the lead types ("Shopify store", "my site is broken") for the right price rows.
export const EXTRA_SERVICES = Object.freeze([
  { key: "store", title: "Website Development (online store)", hi: "ऑनलाइन स्टोर", hinglish: "Online store", platformKey: "website_uiux", platformName: "Website Development", priceService: "store" },
  { key: "fix", title: "Website Development (fixes)", hi: "वेबसाइट ठीक करना", hinglish: "Website fix", platformKey: "website_uiux", platformName: "Website Development", priceService: "fix" },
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
  { key: "b2b", title: "B2B", hi: "B2B (बिज़नेस के लिए)", hinglish: "B2B" },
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
  ai_automation: ["automate_what", "existing_tools"],
  creative_design: ["creative_what", "creative_count", "look"],
  software: ["software_purpose", "software_users", "existing_tools"],
  lead_generation: ["lead_target", "area", "lead_channel"],
  video: ["video_type", "video_count", "video_use"],
  cgi_video: ["video_type", "video_use", "look"],
  modeling_3d: ["model_what", "model_use"],
  influencer: ["promote", "social_platforms", "area"],
  ugc: ["promote", "video_count", "social_platforms"],
  writing: ["writing_what", "writing_count", "tone"],
  customer_support: ["support_channel", "support_volume"],
  crm_erp: ["crm_purpose", "crm_users", "existing_tools"],
  voice_agent: ["voice_purpose", "voice_language"],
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
  automate_what: "which work they want automated (replies, follow-ups, data entry, reports, ...)",
  existing_tools: "the tools or software they use today (Excel, Tally, Zoho, nothing yet, ...)",
  creative_what: "what to design (posters, social media posts, brochures, menu cards, ...)",
  creative_count: "roughly how many designs",
  software_purpose: "what the software should do for them",
  software_users: "who will use it (their team, their customers, both) and roughly how many people",
  lead_target: "who they want as leads (type of customer)",
  lead_channel: "how the leads should reach them (calls, WhatsApp, forms, email)",
  video_type: "the kind of video (ad, product video, reel, explainer, ...)",
  video_count: "how many videos",
  video_use: "where the video will be used (Instagram, YouTube, website, ads)",
  model_what: "what to model in 3D (a product, a building, a character, ...)",
  model_use: "what the 3D model is for (a website, an ad, printing, a game, ...)",
  writing_what: "what to write (website text, blogs, social media captions, product descriptions, ...)",
  writing_count: "roughly how much (pages, articles a month, ...)",
  support_channel: "where customers should get help (calls, WhatsApp, email, chat)",
  support_volume: "roughly how many customer messages or calls a day",
  crm_purpose: "what the CRM or ERP should manage (leads, sales, stock, billing, staff, ...)",
  crm_users: "how many people in their team will use it",
  voice_purpose: "what the voice agent should do on calls (answer questions, book appointments, follow up leads, ...)",
  voice_language: "the language(s) of the calls (Hindi, English, both, another)",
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
  // round 8 (B3): any number of products (3.3); a custom store is for custom features (pricing.js CUSTOM_STORE_RE).
  { id: "store_basic", service: "store", scenario: "Shopify or WooCommerce online store", low: 15000, high: 40000, unit: "one_time", time: "2 to 3 weeks" },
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
export const INSTALLMENTS = Object.freeze([0.2, 0.4, 0.4]); // the default plan's shares: 20% to start, 40% after phase 2, 40% after phase 3 (service-payment-plan.js DEFAULT_PAYMENT_PLAN)
export const HIGH_VALUE_THRESHOLD = 30000; // ₹30,000+: Talk to an expert first + automatic alert

// ------------------------------------------------------------------ Talk to an expert / hours
export const DEFAULT_TALK_TO_EXPERT_NUMBER = "918447788703"; // +91 84477 88703 (admin panel can change it)
export const BUSINESS_HOURS = Object.freeze({ tz: "Asia/Kolkata", days: [1, 2, 3, 4, 5, 6], startHour: 9, endHour: 21 }); // Mon–Sat 9am–9pm
export const QUIET_HOURS = Object.freeze({ tz: "Asia/Kolkata", startHour: 21, endHour: 9 }); // no follow-ups 9pm–9am

// ------------------------------------------------------------------ follow-ups / timers
export const FOLLOW_UP = Object.freeze({ maxPerStage: 2, firstAfterHours: [3, 6], secondAfterDays: [3, 4] });
export const NO_ACCEPT_UPDATE_HOURS = 24; // "Still finding the best fit…", send to the next matches, alert the team
export const NO_ACCEPT_REFUND_HOURS = 48; // tell the lead, start the 20% refund
// Round 4 (C2): expert rounds when nobody accepts (Admin → WhatsApp Bot → Refunds). Round 1 = the client's
// top 3; round 2 at noAcceptUpdateHours = the next ROUND2_EXPERTS (the unanswered round-1 invites expire
// first so their slots are free: 5 open invites at most); then an internal team member; then the PM is told.
export const ROUND2_EXPERTS = 4;
export const INTERNAL_ROUND_HOURS = 36;
export const PM_ALERT_HOURS = 42;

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
  // round 8 (B4): clients outside India (currencies at the admin's rates, GST on exports, international cards)
  INTERNATIONAL: "international",
});

// ------------------------------------------------------------------ button ids (prefix "ws_", never "wa_")
// Format "ws_<action>[:<arg>[:<arg>]]". All titles must fit 20 characters (list rows 24).
export const BUTTON_PREFIX = "ws_";
export const BTN = Object.freeze({
  SERVICE: "svc", // ws_svc:<serviceKey>
  SERVICE_PAGE: "svcp", // ws_svcp:<page>  ("More services": the next page of the step 1 list, 0-based)
  BUSINESS: "biz", // ws_biz:<businessKey>
  ANSWER: "ans", // ws_ans:<topic>:<optionIndex>
  STYLE: "style", // ws_style:<1|2|3>
  OPTION: "opt", // ws_opt:<basic|recommended|smaller|combo>
  NAME_OK: "nameok", // ws_nameok  (use the WhatsApp name)
  TALK: "talk", // ws_talk  (Talk to a human; the spec's "Talk to an expert")
  VIEW_PROPOSAL: "view", // ws_view  (View proposal → magic link to this proposal)
  RETRY_PAY: "retrypay", // ws_retrypay
  SEE_EXPERTS: "experts", // ws_experts
  SEND_REQUEST: "req", // ws_req:<freelancerId>
  SEND_TOP3: "top3", // ws_top3  (older cards; the cards after the payment have "Let us choose" instead)
  CHOOSE_FOR_ME: "choose", // ws_choose  (round 5 P3: "Let us choose": the best matches get the requests)
  HIRE: "hire", // ws_hire:<proposalId>
  VIEW_PROJECT: "project", // ws_project
  CONTINUE: "cont", // ws_cont  (back to the step the lead was on)
  REMIND: "remind", // ws_remind:<evening|tomorrow|no>
  ADD_ON: "addon", // ws_addon:<yes|no>
  MENU: "menu", // ws_menu
  NEW_PROJECT: "new", // ws_new  (welcome back: a fresh project, the old plan is cleared)
  RETRY: "retry", // ws_retry  (saving the proposal failed or took too long: try that step again)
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
